using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace PublicSite.SiteBuilder;

/// <summary>
/// A tune's <c>tune.json</c>, next to its <c>.bww</c> files in <c>tunes/&lt;slug&gt;/</c>. The rights fields are required:
/// the site only holds public-domain melodies in settings whose author dedicated them to the public domain (CC0) or
/// licensed them under CC BY 4.0 (see docs/tune-rights.md).
/// </summary>
internal sealed record TuneFile
{
    public string Title { get; init; } = "";
    public string? Slug { get; init; }
    public string Type { get; init; } = "";
    public string Composer { get; init; } = "";
    /// <summary>Why the melody is in the public domain, for example "Traditional; first printed 1829".</summary>
    public string Melody { get; init; } = "";
    public TuneSetting Setting { get; init; } = new();
    public IReadOnlyList<TunePart> Parts { get; init; } = [];
    /// <summary>True for the sample tunes the site is built with before any tune is signed off.</summary>
    public bool Sample { get; init; }
}

internal sealed record TuneSetting
{
    /// <summary>Who wrote this setting (the .bww): a name, or "the bww-render contributors".</summary>
    public string By { get; init; } = "";
    /// <summary><c>CC0-1.0</c> or <c>CC-BY-4.0</c>.</summary>
    public string Licence { get; init; } = "";
    /// <summary>Where the setting came from, when it is copied from a public-domain collection.</summary>
    public string? Source { get; init; }
}

internal sealed record TunePart
{
    public string Name { get; init; } = "Melody";
    public IReadOnlyList<string> Bww { get; init; } = [];
}

/// <summary>A tune folder read and checked: its file, its slug and the .bww paths of each part.</summary>
internal sealed record LoadedTune(TuneFile File, string Slug, string Folder, IReadOnlyList<(TunePart Part, IReadOnlyList<string> Paths)> Parts);

internal static partial class TuneFiles
{
    public static readonly IReadOnlyDictionary<string, (string Name, string Url)> Licences = new Dictionary<string, (string, string)>
    {
        ["CC0-1.0"] = ("CC0 1.0 (public domain)", "https://creativecommons.org/publicdomain/zero/1.0/"),
        ["CC-BY-4.0"] = ("CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/"),
    };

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
        if (string.IsNullOrWhiteSpace(tune.Melody)) Problem("\"melody\" must say why the melody is in the public domain.");
        if (string.IsNullOrWhiteSpace(tune.Setting.By)) Problem("\"setting.by\" must name who wrote this setting.");
        if (!Licences.ContainsKey(tune.Setting.Licence)) Problem($"\"setting.licence\" must be one of {string.Join(", ", Licences.Keys)}.");
        var slug = string.IsNullOrWhiteSpace(tune.Slug) ? name : tune.Slug;
        if (!SlugPattern().IsMatch(slug)) Problem($"the slug '{slug}' must be lower-case words joined by hyphens.");
        if (tune.Parts.Count == 0) Problem("\"parts\" needs at least one part with a .bww file.");

        var parts = new List<(TunePart, IReadOnlyList<string>)>();
        foreach (var part in tune.Parts)
        {
            if (part.Bww.Count == 0) Problem($"part '{part.Name}' has no .bww file.");
            var paths = new List<string>();
            foreach (var bww in part.Bww)
            {
                var path = Path.GetFullPath(Path.Combine(folder, bww));
                if (!path.StartsWith(Path.GetFullPath(folder) + Path.DirectorySeparatorChar, StringComparison.Ordinal))
                    Problem($"'{bww}' must be inside the tune's folder.");
                else if (!File.Exists(path)) Problem($"'{bww}' was not found.");
                else paths.Add(path);
            }

            parts.Add((part, paths));
        }

        return problems.Count == before ? new LoadedTune(tune, slug, folder, parts) : null;
    }
}
