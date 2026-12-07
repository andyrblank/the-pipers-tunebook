using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using BwwRender;
using BwwRender.Engraving;
using BwwRender.Pdf;
using BwwRender.Verovio;

namespace PublicSite.SiteBuilder;

/// <summary>What to build from, where to, and with which Verovio engine.</summary>
internal sealed record BuildOptions
{
    public IReadOnlyList<string> TuneFolders { get; init; } = [];
    public string Out { get; init; } = "site";
    /// <summary>Project root used to resolve and protect build paths. Defaults to the current directory.</summary>
    public string? ProjectRoot { get; init; }
    /// <summary>Published <c>PublicSite.App</c> <c>wwwroot</c> folder (contains <c>index.html</c> and <c>_framework/</c>).</summary>
    public string? App { get; init; }
    /// <summary>SPA base href, for example <c>/</c> or <c>/pipers-tunebook/</c>.</summary>
    public string BaseHref { get; init; } = "/";
    /// <summary>Contact email or URL shown in the site disclaimer.</summary>
    public string Contact { get; init; } = CommandLine.DefaultContact;
    /// <summary>Folder containing <c>verovio.mjs</c>, <c>verovio-module.mjs</c> (or wasm), and licence files.</summary>
    public string? VerovioJs { get; init; }
    /// <summary>Verovio's <c>data</c> folder; empty means <see cref="VerovioLocator"/> looks for it.</summary>
    public string VerovioData { get; init; } = "";
    /// <summary>The Verovio library file; empty means <see cref="VerovioLocator"/> looks for it.</summary>
    public string VerovioLibrary { get; init; } = "";
}

internal sealed record BuildReport(int Tunes, int Pages, IReadOnlyList<string> Problems, IReadOnlyList<string> Warnings);

internal sealed partial class Builder(BuildOptions options, IEngraver engraver, IPdfMaker pdf)
{
    private static readonly UTF8Encoding Utf8 = new(false);
    private static readonly long MaxBwwFileBytes = BwwLimitOptions.Default.MaxBwwChars * 4L + 4;

    private sealed record EngravedPartState(
        int PartId,
        string Name,
        int Order,
        bool PlaysTogether,
        bool Stacks,
        string? CompatibilityReason,
        IReadOnlyList<TuneSourceJson> Sources,
        IReadOnlyList<PartShape> Shapes,
        BwwmPart? ScoreBwwmPart,
        int FirstSourceId);

    private sealed record TuneSourceJson(
        int Id,
        string Title,
        int Tempo,
        string Meter,
        string DesktopSvgUrl,
        string PhoneSvgUrl,
        string TimelineUrl,
        string LettersPdfUrl,
        string NoLettersPdfUrl,
        string BwwUrl,
        string BwwFileName);

    private sealed record TunePartJson(
        int Id,
        string Name,
        int Order,
        bool PlaysTogether,
        bool Stacks,
        string? CompatibilityReason,
        IReadOnlyList<TuneSourceJson> Sources);

    private sealed record TuneScoreJson(
        string Key,
        IReadOnlyList<int> PartIds,
        string DesktopSvgUrl,
        string PhoneSvgUrl,
        string LettersPdfUrl,
        string NoLettersPdfUrl);

    private sealed record TuneDetailJson(
        string Slug,
        string Title,
        string Type,
        string Composer,
        bool Sample,
        string? BwwmUrl,
        IReadOnlyList<TunePartJson> Parts,
        IReadOnlyList<TuneScoreJson> Scores);

    private sealed record CatalogTuneJson(
        string Slug,
        string Title,
        string Type,
        string Composer,
        int Tempo,
        int PartCount,
        IReadOnlyList<string> PartNames,
        bool MultiPart,
        bool Sample);

    private sealed record CatalogManifestJson(
        string SiteName,
        string EngraverVersion,
        bool VerovioReady,
        string Contact,
        string Disclaimer,
        IReadOnlyDictionary<string, IReadOnlyDictionary<string, object>> Layouts,
        IReadOnlyList<CatalogTuneJson> Tunes);

    /// <summary>The engraver: native Verovio in the worker process that sits next to this program.</summary>
    /// <exception cref="VerovioNotFoundException">Verovio or the worker could not be found; the message says how to fix that.</exception>
    public static IEngraver CreateEngraver(BuildOptions o)
    {
        var verovio = VerovioLocator.Resolve(o.VerovioData, o.VerovioLibrary, Environment.GetEnvironmentVariable,
            Directory.GetCurrentDirectory(), BuildInfo.BwwRenderRoot);
        if (!File.Exists(VerovioLocator.WorkerPath))
            throw new VerovioNotFoundException($"The engraving worker '{VerovioLocator.WorkerPath}' is missing; build the site builder again (dotnet build).");
        var host = Path.GetFileNameWithoutExtension(Environment.ProcessPath) == "dotnet" ? Environment.ProcessPath! : "dotnet";
        return new NativeWorkerEngraver(new NativeWorkerOptions(VerovioLocator.WorkerPath, verovio.Data, verovio.Library, TimeoutSeconds: 120, Dotnet: host));
    }

    public async Task<BuildReport> BuildAsync(CancellationToken ct = default)
    {
        var projectRoot = Path.GetFullPath(options.ProjectRoot ?? Directory.GetCurrentDirectory());
        var output = ValidateOutputPath(options.Out, projectRoot,
            options.TuneFolders.Concat([options.App, options.VerovioJs, options.VerovioData, options.VerovioLibrary])
                .Where(path => !string.IsNullOrWhiteSpace(path)).Select(path => path!));
        var problems = new List<string>();
        var warnings = new List<string>();
        var tunes = options.TuneFolders.SelectMany(f => TuneFiles.LoadAll(f, problems)).ToList();
        foreach (var dupe in tunes.GroupBy(t => t.Slug).Where(g => g.Count() > 1))
            problems.Add($"Two tunes use the slug '{dupe.Key}'.");
        if (problems.Count > 0) return new BuildReport(0, 0, problems, warnings);

        if (Directory.Exists(output)) Directory.Delete(output, recursive: true);
        Directory.CreateDirectory(output);

        var baseHref = SpaHostFiles.NormalizeBaseHref(options.BaseHref);
        if (!string.IsNullOrWhiteSpace(options.App) && Directory.Exists(options.App))
        {
            CopyDirectory(options.App, output);
            var indexPath = Path.Combine(output, "index.html");
            if (File.Exists(indexPath))
            {
                var updatedIndex = SpaHostFiles.RewriteBaseHref(File.ReadAllText(indexPath), baseHref);
                File.WriteAllText(indexPath, updatedIndex, Utf8);
                File.Delete(indexPath + ".br");
                File.Delete(indexPath + ".gz");
            }
            else
            {
                warnings.Add($"No index.html found in --app '{options.App}'; wrote a fallback shell.");
                Write(output, "index.html", SpaHostFiles.FallbackPlaceholderIndex(baseHref));
            }
        }
        else
        {
            warnings.Add("No --app: built data and fallback host without the Blazor WebAssembly bundle.");
            Write(output, "index.html", SpaHostFiles.FallbackPlaceholderIndex(baseHref));
        }

        Write(output, "404.html", SpaHostFiles.Build404Html(baseHref));

        var verovioReady = !string.IsNullOrWhiteSpace(options.VerovioJs) && Directory.Exists(options.VerovioJs);
        if (verovioReady)
            CopyDirectory(options.VerovioJs!, Path.Combine(output, "verovio"));
        else
            warnings.Add("No --verovio-js: in-browser opening will run without client-side Verovio engraving.");

        var catalogTunes = new List<CatalogTuneJson>();
        var pages = 0;
        foreach (var tune in tunes.OrderBy(t => t.File.Title, StringComparer.OrdinalIgnoreCase))
        {
            var before = problems.Count;
            var (summary, engravedCount) = await BuildTuneAsync(output, tune, problems, warnings, ct);
            if (problems.Count == before && summary is not null)
            {
                catalogTunes.Add(summary);
                pages += engravedCount;
            }
        }

        var layouts = new Dictionary<string, IReadOnlyDictionary<string, object>>
        {
            ["desktop"] = MusicLayouts.DesktopLayout().Options,
            ["phone"] = MusicLayouts.PhoneLayout().Options,
            ["print"] = MusicLayouts.PrintLayout().Options,
            ["scoreDesktop"] = MusicLayouts.ScoreDesktopLayout().Options,
            ["scorePhone"] = MusicLayouts.ScorePhoneLayout().Options,
            ["scorePrint"] = MusicLayouts.ScorePrintLayout().Options,
        };

        var manifest = new CatalogManifestJson(
            SpaHostFiles.SiteName,
            BwwRender.Engraving.EngraverVersion.Current,
            verovioReady,
            options.Contact,
            SpaHostFiles.DefaultDisclaimer,
            layouts,
            catalogTunes);
        Write(output, Path.Combine("data", "catalog.json"), JsonSerializer.Serialize(manifest, JsonSerializerOptions.Web));

        return new BuildReport(catalogTunes.Count, pages + 1, problems, warnings);
    }

    /// <summary>Resolves the output and refuses to clear the project or any configured build input.</summary>
    internal static string ValidateOutputPath(string outputPath, string projectRoot, IEnumerable<string> inputPaths)
    {
        var root = Path.GetFullPath(projectRoot);
        var output = Path.GetFullPath(outputPath, root);
        var comparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        if (output.Equals(Path.TrimEndingDirectorySeparator(root), comparison) || IsWithin(root, output, comparison))
            throw new InvalidOperationException($"Output directory '{output}' overlaps the project root '{root}' and cannot be cleared.");

        foreach (var inputPath in inputPaths)
        {
            var input = Path.GetFullPath(inputPath, root);
            if (Overlaps(output, input))
                throw new InvalidOperationException($"Output directory '{output}' overlaps build input '{input}' and cannot be cleared.");
        }

        return output;

        static bool Overlaps(string first, string second)
        {
            var comparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
            var firstFull = Path.TrimEndingDirectorySeparator(Path.GetFullPath(first));
            var secondFull = Path.TrimEndingDirectorySeparator(Path.GetFullPath(second));
            return firstFull.Equals(secondFull, comparison) || IsWithin(firstFull, secondFull, comparison) || IsWithin(secondFull, firstFull, comparison);
        }

        static bool IsWithin(string path, string parent, StringComparison comparison)
        {
            var prefix = Path.EndsInDirectorySeparator(parent) ? parent : parent + Path.DirectorySeparatorChar;
            return path.StartsWith(prefix, comparison);
        }
    }

    private async Task<(CatalogTuneJson? Summary, int EngravedCount)> BuildTuneAsync(
        string output, LoadedTune tune, List<string> problems, List<string> warnings, CancellationToken ct)
    {
        var relBase = $"data/tunes/{tune.Slug}";
        var folder = Path.Combine(output, "data", "tunes", tune.Slug);
        Directory.CreateDirectory(folder);

        var sourceId = 0;
        var partStates = new List<EngravedPartState>();
        var bwwmInputs = new List<BwwmPartInput>();
        var canWriteBwwm = tune.BwwmPath is null && tune.Parts.Count > 1;

        for (var partIndex = 0; partIndex < tune.Parts.Count; partIndex++)
        {
            var part = tune.Parts[partIndex];
            var partId = partIndex + 1;
            var sourcesJson = new List<TuneSourceJson>();
            var shapes = new List<PartShape>();
            BwwmPart? scorePart = null;
            var firstSourceId = 0;

            foreach (var src in part.Sources)
            {
                sourceId++;
                var name = $"{tune.Slug}/{src.FileName}";
                string? text = src.InlineBwwText;
                byte[]? rawBytes = null;

                if (text is null && src.FilePath is not null)
                {
                    try
                    {
                        using var input = new FileStream(src.FilePath, FileMode.Open, FileAccess.Read, FileShare.Read);
                        if (input.Length > MaxBwwFileBytes)
                        {
                            problems.Add($"{name}: file is too large to read safely ({input.Length} bytes; maximum is {MaxBwwFileBytes} bytes).");
                            continue;
                        }

                        rawBytes = new byte[checked((int)input.Length)];
                        input.ReadExactly(rawBytes);
                    }
                    catch (IOException ex)
                    {
                        problems.Add($"{name}: could not read the file: {ex.Message}");
                        continue;
                    }

                    text = BwwText.Decode(rawBytes, out _);
                    if (text is null) { problems.Add($"{name}: not a text file."); continue; }
                }

                if (text is null)
                {
                    problems.Add($"{name}: missing source text.");
                    continue;
                }

                if (BwwLimits.CheckText(text) is { } tooLarge)
                {
                    problems.Add($"{name}: {tooLarge.Message}");
                    continue;
                }

                var parsed = BwwParser.Parse(text);
                if (parsed.Diagnostics.Count > 0)
                {
                    problems.AddRange(parsed.Diagnostics.Select(d => $"{name}:{d.Line}:{d.Column}: {d.Message}"));
                    continue;
                }

                var music = parsed.Tune;
                warnings.AddRange(BarCheck.Run(music).Select(b => $"{name}: {b.Message}"));
                EngravedTune sheets;
                try
                {
                    sheets = await TuneSheets.EngraveAsync(music, engraver, ct);
                }
                catch (EngravingException ex)
                {
                    problems.Add($"{name}: {ex.Message}");
                    continue;
                }

                var title = string.IsNullOrWhiteSpace(music.Title) ? tune.File.Title : music.Title;
                var label = $"{title}, sheet music with letters";
                var desktop = WebSvg.Prepare(sheets.DesktopSvg, $"m{sourceId}-", sourceId, "desktop", label);
                var phone = WebSvg.Prepare(sheets.PhoneSvg, $"m{sourceId}p-", sourceId, "phone", label);
                if (desktop is null || phone is null) { problems.Add($"{name}: the engraved SVG is not plain SVG."); continue; }

                var stem = $"{sourceId}";
                File.WriteAllText(Path.Combine(folder, $"{stem}-desktop.svg"), desktop, Utf8);
                File.WriteAllText(Path.Combine(folder, $"{stem}-phone.svg"), phone, Utf8);
                File.WriteAllText(Path.Combine(folder, $"{stem}.timeline.json"), JsonSerializer.Serialize(sheets.Timeline, JsonSerializerOptions.Web), Utf8);
                File.WriteAllBytes(Path.Combine(folder, $"{stem}-letters.pdf"), pdf.Make(sheets.PrintLetters, SpaHostFiles.PdfKeyLine));
                File.WriteAllBytes(Path.Combine(folder, $"{stem}-no-letters.pdf"), pdf.Make(sheets.PrintPlain, null));

                var destBwwPath = Path.Combine(folder, src.FileName);
                if (src.FilePath is not null)
                    File.Copy(src.FilePath, destBwwPath, overwrite: true);
                else
                    File.WriteAllText(destBwwPath, text, Utf8);

                shapes.Add(PartShape.FromTune(music));
                if (firstSourceId == 0)
                {
                    firstSourceId = sourceId;
                    scorePart = new BwwmPart(Slug(part.Name), part.Name, null, partId, text, parsed);
                }
                if (part.Sources.Count == 1 && canWriteBwwm)
                    bwwmInputs.Add(new BwwmPartInput(Slug(part.Name), part.Name, null, partId, text));
                else
                    canWriteBwwm = false;

                sourcesJson.Add(new TuneSourceJson(
                    sourceId,
                    title,
                    PlayerTempo.For(music.Tempo),
                    music.Meter.ToString(),
                    $"{relBase}/{stem}-desktop.svg",
                    $"{relBase}/{stem}-phone.svg",
                    $"{relBase}/{stem}.timeline.json",
                    $"{relBase}/{stem}-letters.pdf",
                    $"{relBase}/{stem}-no-letters.pdf",
                    $"{relBase}/{Uri.EscapeDataString(src.FileName)}",
                    src.FileName));
            }

            partStates.Add(new EngravedPartState(
                partId,
                part.Name,
                partIndex,
                true,
                part.Sources.Count == 1,
                part.Sources.Count > 1 ? "Stacked score is only supported for single-file parts." : null,
                sourcesJson,
                shapes,
                scorePart,
                firstSourceId));
        }

        if (partStates.Count == 0 || partStates.Any(p => p.Sources.Count == 0))
            return (null, 0);

        // Compute play-along & stacking compatibility against Part 1.
        var reference = partStates[0];
        var finalParts = new List<TunePartJson>(partStates.Count);
        var stackable = new List<EngravedPartState>();
        if (reference.Stacks && reference.ScoreBwwmPart is not null) stackable.Add(reference);
        finalParts.Add(new TunePartJson(
            reference.PartId,
            reference.Name,
            reference.Order,
            true,
            reference.Stacks,
            reference.CompatibilityReason,
            reference.Sources));

        for (var i = 1; i < partStates.Count; i++)
        {
            var candidate = partStates[i];
            var compat = PartCompatibility.Check(reference.Name, reference.Shapes, candidate.Name, candidate.Shapes);
            var canStack = compat.Stacks && candidate.Stacks && candidate.ScoreBwwmPart is not null;
            var reason = compat.Reason ?? candidate.CompatibilityReason;
            var resolved = candidate with { PlaysTogether = compat.PlaysTogether, Stacks = canStack, CompatibilityReason = reason };
            if (canStack) stackable.Add(resolved);
            finalParts.Add(new TunePartJson(
                resolved.PartId,
                resolved.Name,
                resolved.Order,
                resolved.PlaysTogether,
                resolved.Stacks,
                resolved.CompatibilityReason,
                resolved.Sources));
        }

        string? bwwmUrl = null;
        if (tune.BwwmPath is not null)
        {
            var fileName = $"{tune.Slug}.bwwm";
            File.Copy(tune.BwwmPath, Path.Combine(folder, fileName), overwrite: true);
            bwwmUrl = $"{relBase}/{fileName}";
        }
        else if (canWriteBwwm && bwwmInputs.Count == partStates.Count && bwwmInputs.Count >= 2)
        {
            var fileName = $"{tune.Slug}.bwwm";
            var xml = BwwmWriter.Write(bwwmInputs);
            File.WriteAllText(Path.Combine(folder, fileName), xml, Utf8);
            bwwmUrl = $"{relBase}/{fileName}";
        }

        // Pre-engrave stacked score combinations (2..4 stackable parts).
        var scores = new List<TuneScoreJson>();
        var scoreCount = 0;
        if (stackable.Count >= 2)
        {
            foreach (var combo in ScoreCombinations(stackable, maxSize: 4))
            {
                var partIds = combo.Select(c => c.PartId).ToList();
                var key = string.Join("-", partIds);
                var meiParts = combo.Select(c => new MeiScorePart(c.FirstSourceId, c.ScoreBwwmPart!)).ToList();
                EngravedScore score;
                try
                {
                    score = await TuneSheets.EngraveScoreAsync(meiParts, engraver, ct);
                }
                catch (EngravingException ex)
                {
                    warnings.Add($"{tune.Slug} (score {key}): {ex.Message}");
                    continue;
                }

                var label = $"{tune.File.Title}, stacked score sheet music with letters";
                var desktop = WebSvg.Prepare(score.DesktopSvg, "k-", partIds[0], "desktop", label);
                var phone = WebSvg.Prepare(score.PhoneSvg, "kp-", partIds[0], "phone", label);
                if (desktop is null || phone is null)
                {
                    warnings.Add($"{tune.Slug} (score {key}): stacked SVG is not plain SVG.");
                    continue;
                }

                var stem = $"score-{key}";
                File.WriteAllText(Path.Combine(folder, $"{stem}-desktop.svg"), desktop, Utf8);
                File.WriteAllText(Path.Combine(folder, $"{stem}-phone.svg"), phone, Utf8);
                File.WriteAllBytes(Path.Combine(folder, $"{stem}-letters.pdf"), pdf.Make(score.PrintLetters, SpaHostFiles.PdfKeyLine));
                File.WriteAllBytes(Path.Combine(folder, $"{stem}-no-letters.pdf"), pdf.Make(score.PrintPlain, null));
                scores.Add(new TuneScoreJson(
                    key,
                    partIds,
                    $"{relBase}/{stem}-desktop.svg",
                    $"{relBase}/{stem}-phone.svg",
                    $"{relBase}/{stem}-letters.pdf",
                    $"{relBase}/{stem}-no-letters.pdf"));
                scoreCount++;
            }
        }

        var detail = new TuneDetailJson(
            tune.Slug,
            tune.File.Title,
            tune.File.Type,
            tune.File.Composer,
            tune.File.Sample,
            bwwmUrl,
            finalParts,
            scores);
        File.WriteAllText(Path.Combine(folder, "tune.json"), JsonSerializer.Serialize(detail, JsonSerializerOptions.Web), Utf8);

        var tempo = finalParts[0].Sources[0].Tempo;
        var summary = new CatalogTuneJson(
            tune.Slug,
            tune.File.Title,
            tune.File.Type,
            tune.File.Composer,
            tempo,
            finalParts.Count,
            finalParts.Select(p => p.Name).ToList(),
            finalParts.Count > 1,
            tune.File.Sample);

        return (summary, finalParts.Count + scoreCount);
    }

    private static IEnumerable<IReadOnlyList<EngravedPartState>> ScoreCombinations(IReadOnlyList<EngravedPartState> parts, int maxSize)
    {
        var limit = Math.Min(maxSize, parts.Count);
        var current = new List<EngravedPartState>(limit);
        for (var size = 2; size <= limit; size++)
        {
            foreach (var combo in Choose(0, size))
                yield return combo;
        }

        IEnumerable<IReadOnlyList<EngravedPartState>> Choose(int start, int remaining)
        {
            if (remaining == 0)
            {
                yield return current.ToArray();
                yield break;
            }
            for (var i = start; i <= parts.Count - remaining; i++)
            {
                current.Add(parts[i]);
                foreach (var next in Choose(i + 1, remaining - 1))
                    yield return next;
                current.RemoveAt(current.Count - 1);
            }
        }
    }

    private void Write(string output, string relative, string content)
    {
        var path = Path.Combine(output, relative);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, content, Utf8);
    }

    internal static string Slug(string text) => NonWord().Replace(text.ToLowerInvariant(), "-").Trim('-') is { Length: > 0 } s ? s : "part";

    [GeneratedRegex("[^a-z0-9]+")]
    private static partial Regex NonWord();

    private static void CopyDirectory(string from, string to, IReadOnlyCollection<string>? skip = null)
    {
        foreach (var file in Directory.EnumerateFiles(from, "*", SearchOption.AllDirectories))
        {
            var relative = Path.GetRelativePath(from, file);
            if (skip is not null && skip.Any(s => relative == s || relative.StartsWith(s + ".", StringComparison.Ordinal))) continue;
            var target = Path.Combine(to, relative);
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            File.Copy(file, target, overwrite: true);
        }
    }
}
