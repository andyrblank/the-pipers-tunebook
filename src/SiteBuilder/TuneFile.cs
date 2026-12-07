using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using BwwRender;

namespace PublicSite.SiteBuilder;

// One folder's tune.json. All music is provided in good faith under the site's disclaimer;
// "melody" and "setting" are optional author/source notes.
// Either "parts" (one or more .bww files per part) or "bwwm" (a single multi-part .bwwm file) is required.
internal sealed record TuneFile
{
    public string Title { get; init; } = "";
    public string? Slug { get; init; }
    public string Type { get; init; } = "";
    public string Composer { get; init; } = "";
    public string? Melody { get; init; }
    public TuneSetting? Setting { get; init; }
    public string? Bwwm { get; init; }
    public IReadOnlyList<TunePart> Parts { get; init; } = [];
    /// <summary>True for the sample tunes carried before the band library is added.</summary>
    public bool Sample { get; init; }
}

internal sealed record TuneSetting
{
    public string By { get; init; } = "";
    public string Licence { get; init; } = "";
    public string? Source { get; init; }
}

internal sealed record TunePart
{
    public string Name { get; init; } = "Melody";
    public IReadOnlyList<string> Bww { get; init; } = [];
}

internal sealed record LoadedPartSource(string FileName, string? FilePath, string? InlineBwwText);

internal sealed record LoadedPart(string Name, IReadOnlyList<LoadedPartSource> Sources);

/// <summary>A tune folder read and checked: its file, its slug, optional .bwwm path, and each part's sources.</summary>
internal sealed record LoadedTune(
    TuneFile File,
    string Slug,
    string Folder,
    string? BwwmPath,
    IReadOnlyList<LoadedPart> Parts);

internal static partial class TuneFiles
{
    private static readonly JsonSerializerOptions Json = new()
    {
        PropertyNameCaseInsensitive = true,
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
    };

    [GeneratedRegex("^[a-z0-9]+(-[a-z0-9]+)*$")]
    private static partial Regex SlugPattern();

    /// <summary>Reads every tune folder under <paramref name="root"/>; problems are collected, not thrown.</summary>
    public static IReadOnlyList<LoadedTune> LoadAll(string root, List<string> problems)
    {
        var tunes = new List<LoadedTune>();
        if (!Directory.Exists(root)) return tunes;
        foreach (var folder in Directory.EnumerateDirectories(root).Order(StringComparer.Ordinal))
        {
            var file = Path.Combine(folder, "tune.json");
            if (!File.Exists(file)) continue;
            if (Load(folder, problems) is { } tune) tunes.Add(tune);
        }

        return tunes;
    }

    public static LoadedTune? Load(string folder, List<string> problems)
    {
        var name = Path.GetFileName(folder);
        TuneFile? tune;
        try
        {
            tune = JsonSerializer.Deserialize<TuneFile>(File.ReadAllText(Path.Combine(folder, "tune.json")), Json);
        }
        catch (JsonException ex)
        {
            problems.Add($"{name}/tune.json: {ex.Message}");
            return null;
        }

        if (tune is null)
        {
            problems.Add($"{name}/tune.json is empty.");
            return null;
        }

        var before = problems.Count;
        void Problem(string text) => problems.Add($"{name}/tune.json: {text}");
        if (string.IsNullOrWhiteSpace(tune.Title)) Problem("\"title\" is required.");
        var slug = string.IsNullOrWhiteSpace(tune.Slug) ? name : tune.Slug;
        if (!SlugPattern().IsMatch(slug)) Problem($"the slug '{slug}' must be lower-case words joined by hyphens.");

        var hasBwwm = !string.IsNullOrWhiteSpace(tune.Bwwm);
        var hasParts = tune.Parts.Count > 0;
        if (hasBwwm && hasParts) Problem("use either \"bwwm\" or \"parts\", not both.");
        if (!hasBwwm && !hasParts) Problem("provide either \"parts\" (with .bww files) or \"bwwm\".");

        string? bwwmPath = null;
        var parts = new List<LoadedPart>();
        var fullFolder = Path.GetFullPath(folder);

        if (hasBwwm)
        {
            var candidate = Path.GetFullPath(Path.Combine(folder, tune.Bwwm!));
            if (!candidate.StartsWith(fullFolder + Path.DirectorySeparatorChar, StringComparison.Ordinal))
            {
                Problem($"'{tune.Bwwm}' must be inside the tune's folder.");
            }
            else if (!File.Exists(candidate))
            {
                Problem($"'{tune.Bwwm}' was not found.");
            }
            else
            {
                bwwmPath = candidate;
                try
                {
                    var bytes = File.ReadAllBytes(candidate);
                    var xml = BwwText.Decode(bytes, out _);
                    if (xml is null)
                    {
                        Problem($"'{tune.Bwwm}' is not a text/XML file.");
                    }
                    else
                    {
                        var doc = BwwmReader.Read(xml);
                        if (doc.Parts.Count == 0)
                        {
                            Problem($"'{tune.Bwwm}' has no parts.");
                        }
                        else
                        {
                            for (var i = 0; i < doc.Parts.Count; i++)
                            {
                                var p = doc.Parts[i];
                                var partName = string.IsNullOrWhiteSpace(p.Name) ? $"Part {i + 1}" : p.Name;
                                var partSlug = Builder.Slug(partName);
                                var exported = doc.ExportPart(p.Id);
                                parts.Add(new LoadedPart(partName, [new LoadedPartSource($"{slug}-{partSlug}.bww", null, exported)]));
                            }
                        }
                    }
                }
                catch (Exception ex) when (ex is IOException or FormatException or InvalidDataException)
                {
                    Problem($"'{tune.Bwwm}': {ex.Message}");
                }
            }
        }
        else if (hasParts)
        {
            foreach (var part in tune.Parts)
            {
                if (part.Bww.Count == 0) Problem($"part '{part.Name}' has no .bww file.");
                var sources = new List<LoadedPartSource>();
                foreach (var bww in part.Bww)
                {
                    var path = Path.GetFullPath(Path.Combine(folder, bww));
                    if (!path.StartsWith(fullFolder + Path.DirectorySeparatorChar, StringComparison.Ordinal))
                        Problem($"'{bww}' must be inside the tune's folder.");
                    else if (!File.Exists(path)) Problem($"'{bww}' was not found.");
                    else sources.Add(new LoadedPartSource(Path.GetFileName(path), path, null));
                }

                parts.Add(new LoadedPart(part.Name, sources));
            }
        }

        return problems.Count == before ? new LoadedTune(tune, slug, folder, bwwmPath, parts) : null;
    }
}
