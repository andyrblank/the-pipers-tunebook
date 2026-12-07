using System.Net.Http.Json;
using System.Text.Json;

namespace PublicSite.App.Services;

/// <summary>Fetches and caches static site catalog, tune manifests, and pre-engraved SVGs.</summary>
public sealed class CatalogStore(HttpClient http)
{
    private CatalogManifest? _catalog;
    private Task<CatalogManifest>? _loadingCatalog;
    private readonly Dictionary<string, TuneDetail> _tunes = new(StringComparer.Ordinal);
    private readonly Dictionary<string, string> _svgCache = new(StringComparer.Ordinal);

    public const string DefaultDisclaimer =
        "Disclaimer: All bagpipe tunes on this site are provided free of charge in good faith for pipers to learn and play. " +
        "Every effort has been made to avoid copyright issues with the music shared here; if anyone believes there is an issue, " +
        "please contact us with the details and we will investigate.";

    public async Task<CatalogManifest> GetCatalogAsync(CancellationToken ct = default)
    {
        if (_catalog is not null) return _catalog;
        _loadingCatalog ??= LoadCatalogCoreAsync(ct);
        try
        {
            _catalog = await _loadingCatalog;
            return _catalog;
        }
        catch
        {
            _loadingCatalog = null;
            throw;
        }
    }

    private async Task<CatalogManifest> LoadCatalogCoreAsync(CancellationToken ct)
    {
        var manifest = await http.GetFromJsonAsync("data/catalog.json", AppJsonContext.Default.CatalogManifest, ct);
        return manifest ?? new CatalogManifest("The Piper's Tunebook", "", false, "", DefaultDisclaimer,
            new Dictionary<string, JsonElement>(), []);
    }

    public async Task<TuneDetail?> GetTuneAsync(string slug, CancellationToken ct = default)
    {
        if (_tunes.TryGetValue(slug, out var cached)) return cached;
        using var response = await http.GetAsync($"data/tunes/{Uri.EscapeDataString(slug)}/tune.json", ct);
        if (!response.IsSuccessStatusCode) return null;
        var detail = await response.Content.ReadFromJsonAsync(AppJsonContext.Default.TuneDetail, ct);
        if (detail is not null) _tunes[slug] = detail;
        return detail;
    }

    public async Task<string> GetSvgAsync(string relativeUrl, CancellationToken ct = default)
    {
        if (_svgCache.TryGetValue(relativeUrl, out var cached)) return cached;
        var svg = await http.GetStringAsync(relativeUrl, ct);
        _svgCache[relativeUrl] = svg;
        return svg;
    }

    public static IReadOnlyList<CatalogTuneSummary> Filter(
        IEnumerable<CatalogTuneSummary> tunes, string? query, string? typeFilter)
    {
        var words = (query ?? "")
            .Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        var hasType = !string.IsNullOrWhiteSpace(typeFilter) && !string.Equals(typeFilter, "All", StringComparison.OrdinalIgnoreCase);

        return tunes.Where(t =>
        {
            if (hasType && !string.Equals(t.Type, typeFilter, StringComparison.OrdinalIgnoreCase))
                return false;
            if (words.Length == 0)
                return true;
            var haystack = $"{t.Title} {t.Type} {t.Composer}".ToLowerInvariant();
            return words.All(w => haystack.Contains(w.ToLowerInvariant(), StringComparison.Ordinal));
        }).ToList();
    }
}
