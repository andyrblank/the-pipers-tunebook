using System.Text.Json;
using BwwRender;
using BwwRender.Engraving;
using Microsoft.JSInterop;

namespace PublicSite.App.Services;

public sealed record LocalEngravedPart(
    string Id,
    string Name,
    string? Description,
    int Order,
    int SourceId,
    string Title,
    string Type,
    string Composer,
    string Meter,
    int Bars,
    int Notes,
    int Tempo,
    IReadOnlyList<string> Problems,
    string Mei,
    string DesktopSvg,
    string PhoneSvg,
    TimelineResult Timeline,
    string BwwText,
    PartShape Shape,
    bool PlaysTogether,
    bool Stacks,
    string? CompatibilityReason);

public sealed record LocalScoreResult(bool Ok, string? Error, string Mei, string DesktopSvg, string PhoneSvg);

/// <summary>
/// Parses .bww and .bwwm files directly in C# WASM via BwwRender and delegates only Verovio SVG rendering to verovio-interop.ts.
/// </summary>
public sealed class LocalEngraverService(IJSRuntime js) : IAsyncDisposable
{
    private IJSObjectReference? _verovio;

    private async Task<IJSObjectReference> VerovioAsync() =>
        _verovio ??= await js.InvokeAsync<IJSObjectReference>("import", "./js/verovio-interop.js");

    public async Task<bool> IsVerovioAvailableAsync()
    {
        try
        {
            var mod = await VerovioAsync();
            return await mod.InvokeAsync<bool>("isAvailable");
        }
        catch (JSException)
        {
            return false;
        }
    }

    public static (bool Ok, string? Error, BwwTune? Tune, string? BwwText, IReadOnlyList<string> Problems, PartShape? Shape)
        ParseSingleBww(string fileName, byte[] bytes)
    {
        if (bytes.LongLength > BwwLimitOptions.Default.MaxBwwChars * 4L + 4)
            return (false, $"{fileName} is too large to read safely in the browser.", null, null, [], null);

        var text = BwwText.Decode(bytes, out _);
        if (text is null)
            return (false, $"{fileName} is not a text file, so it can't be a .bww tune.", null, null, [], null);

        if (BwwLimits.CheckText(text) is { } tooLarge)
            return (false, $"{fileName}: {tooLarge.Message}", null, null, [], null);

        var parsed = BwwParser.Parse(text);
        var tune = parsed.Tune;
        var diagnostics = parsed.Diagnostics.Concat(BwwLimits.CheckTune(tune)).ToList();
        var problems = diagnostics
            .Select(d => $"Line {d.Line}, column {d.Column}: {d.Message}")
            .Concat(BarCheck.Run(tune).Select(b => $"Bar check: {b.Message}"))
            .ToList();

        return (true, null, tune, text, problems, PartShape.FromTune(tune));
    }

    public async Task<(bool Ok, string? Error, LocalEngravedPart? Part)> EngraveBwwPartAsync(
        string id, string name, string? description, int order, int sourceId,
        string fallbackTitle, string bwwText, BwwTune tune, IReadOnlyList<string> problems, PartShape shape,
        bool playsTogether, bool stacks, string? compatibilityReason, CancellationToken ct = default)
    {
        var title = string.IsNullOrWhiteSpace(tune.Title) ? fallbackTitle : tune.Title;
        var withBreaksMei = MeiWriter.Write(tune, new MeiOptions { Letters = true, EncodedBreaks = true, Header = true });
        var reflowedMei = MeiWriter.Write(tune, new MeiOptions { Letters = true, EncodedBreaks = false, Header = true });

        var verovio = await VerovioAsync();
        string[] desktopPages;
        string[] phonePages;
        try
        {
            desktopPages = await verovio.InvokeAsync<string[]>("engraveMei", ct, withBreaksMei, SerializeLayout(MusicLayouts.DesktopLayout()));
            phonePages = await verovio.InvokeAsync<string[]>("engraveMei", ct, reflowedMei, SerializeLayout(MusicLayouts.PhoneLayout()));
        }
        catch (JSException ex)
        {
            return (false, $"Verovio could not engrave '{name}': {ex.Message}", null);
        }

        if (desktopPages.Length == 0 || phonePages.Length == 0)
            return (false, $"Verovio returned no pages for '{name}'.", null);

        var label = $"{title} ({name}), sheet music with letters";
        var desktopSvg = WebSvg.Prepare(desktopPages[0], $"m{sourceId}-", sourceId, "desktop", label);
        var phoneSvg = WebSvg.Prepare(phonePages[0], $"m{sourceId}p-", sourceId, "phone", label);
        if (desktopSvg is null || phoneSvg is null)
            return (false, "The engraved SVG was not plain SVG, so it cannot be displayed.", null);

        var part = new LocalEngravedPart(
            Id: id,
            Name: name,
            Description: description,
            Order: order,
            SourceId: sourceId,
            Title: title,
            Type: tune.TuneType,
            Composer: tune.Composer,
            Meter: tune.Meters.Count > 0 ? tune.Meters[0].ToString() : tune.Meter.ToString(),
            Bars: tune.Measures.Count,
            Notes: tune.Notes.Count(),
            Tempo: PlayerTempo.For(tune.Tempo),
            Problems: problems,
            Mei: withBreaksMei,
            DesktopSvg: desktopSvg,
            PhoneSvg: phoneSvg,
            Timeline: Timeline.Build(tune),
            BwwText: bwwText,
            Shape: shape,
            PlaysTogether: playsTogether,
            Stacks: stacks,
            CompatibilityReason: compatibilityReason);

        return (true, null, part);
    }

    public async Task<LocalScoreResult> EngraveScoreAsync(IReadOnlyList<LocalEngravedPart> parts, string title, CancellationToken ct = default)
    {
        if (parts.Count < 2)
            return new(false, "At least two parts are required for a stacked score.", "", "", "");

        var scoreParts = new List<MeiScorePart>(parts.Count);
        foreach (var p in parts.OrderBy(x => x.Order))
        {
            var parsed = BwwParser.Parse(p.BwwText);
            if (parsed.Diagnostics.FirstOrDefault() is { } diag)
                return new(false, $"Part '{p.Name}', line {diag.Line}: {diag.Message}", "", "", "");
            scoreParts.Add(new MeiScorePart(p.SourceId, new BwwmPart(p.Id, p.Name, p.Description, p.Order, p.BwwText, parsed)));
        }

        string withBreaksMei;
        string reflowedMei;
        try
        {
            withBreaksMei = MeiWriter.WriteScore(scoreParts, new MeiOptions { Letters = true, EncodedBreaks = true, Header = true });
            reflowedMei = MeiWriter.WriteScore(scoreParts, new MeiOptions { Letters = true, EncodedBreaks = false, Header = true });
        }
        catch (ArgumentException ex)
        {
            return new(false, ex.Message, "", "", "");
        }

        var verovio = await VerovioAsync();
        string[] desktopPages;
        string[] phonePages;
        try
        {
            desktopPages = await verovio.InvokeAsync<string[]>("engraveMei", ct, withBreaksMei, SerializeLayout(MusicLayouts.ScoreDesktopLayout()));
            phonePages = await verovio.InvokeAsync<string[]>("engraveMei", ct, reflowedMei, SerializeLayout(MusicLayouts.ScorePhoneLayout()));
        }
        catch (JSException ex)
        {
            return new(false, $"Verovio could not engrave stacked score: {ex.Message}", "", "", "");
        }

        var firstSourceId = parts[0].SourceId;
        var label = $"{title}, combined score with letters";
        var desktopSvg = WebSvg.Prepare(desktopPages[0], "k-", firstSourceId, "desktop", label);
        var phoneSvg = WebSvg.Prepare(phonePages[0], "kp-", firstSourceId, "phone", label);
        if (desktopSvg is null || phoneSvg is null)
            return new(false, "The engraved score SVG was not plain SVG.", "", "", "");

        return new(true, null, withBreaksMei, desktopSvg, phoneSvg);
    }

    public async Task<IReadOnlyList<string>> RenderPrintPagesAsync(string mei, string title, bool isScore, CancellationToken ct = default)
    {
        var layout = isScore ? MusicLayouts.ScorePrintLayout() : MusicLayouts.PrintLayout();
        var prefix = isScore ? "k9" : "m9";
        var verovio = await VerovioAsync();
        var rawPages = await verovio.InvokeAsync<string[]>("engraveMei", ct, mei, SerializeLayout(layout));
        var prepared = new List<string>(rawPages.Length);
        for (var i = 0; i < rawPages.Length; i++)
        {
            var svg = WebSvg.Prepare(rawPages[i], $"{prefix}{i}-", 1, "print", $"{title}, page {i + 1}");
            if (svg is not null) prepared.Add(svg);
        }
        return prepared;
    }

    private static string SerializeLayout(EngraveLayout layout) => JsonSerializer.Serialize(layout.Options);

    public async ValueTask DisposeAsync()
    {
        if (_verovio is not null)
        {
            try { await _verovio.DisposeAsync(); } catch (JSDisconnectedException) { }
        }
    }
}
