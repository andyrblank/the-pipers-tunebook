using System.Text.Json;
using System.Text.RegularExpressions;

namespace PublicSite.SiteBuilder;

/// <summary>Helpers for publishing the Blazor WebAssembly SPA shell and GitHub Pages fallback routing.</summary>
internal static partial class SpaHostFiles
{
    public const string SiteName = "The Piper's Tunebook";

    public const string PdfKeyLine = BwwRender.Letters.KeyLine + "  birl = birl mark";

    public const string DefaultDisclaimer =
        "Disclaimer: All bagpipe tunes on this site are provided free of charge in good faith for pipers to learn and play. " +
        "Every effort has been made to avoid copyright issues with the music shared here; if anyone believes there is an issue, " +
        "please contact us with the details and we will investigate.";

    public static string NormalizeBaseHref(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return "/";
        var trimmed = raw.Trim();
        if (!trimmed.StartsWith('/')) trimmed = "/" + trimmed;
        if (!trimmed.EndsWith('/')) trimmed += "/";
        return trimmed;
    }

    public static string RewriteBaseHref(string indexHtml, string baseHref)
    {
        var normalized = NormalizeBaseHref(baseHref);
        if (BaseTagPattern().IsMatch(indexHtml))
            return BaseTagPattern().Replace(indexHtml, $"<base href=\"{normalized}\" />", count: 1);
        return indexHtml;
    }

    public static string FallbackPlaceholderIndex(string baseHref)
    {
        var normalized = NormalizeBaseHref(baseHref);
        return $$"""
            <!DOCTYPE html>
            <html lang="en">
            <head>
              <meta charset="utf-8" />
              <meta name="viewport" content="width=device-width, initial-scale=1.0" />
              <title>{{SiteName}}</title>
              <base href="{{normalized}}" />
            </head>
            <body>
              <div id="app">The Piper's Tunebook</div>
            </body>
            </html>
            """;
    }

    public static string Build404Html(string baseHref)
    {
        var normalized = NormalizeBaseHref(baseHref);
        var baseJson = JsonSerializer.Serialize(normalized);
        return $$"""
            <!DOCTYPE html>
            <html lang="en">
            <head>
              <meta charset="utf-8" />
              <title>Redirecting - {{SiteName}}</title>
              <script>
                (function () {
                  var baseHref = {{baseJson}};
                  var path = location.pathname || '/';
                  var rel = path.startsWith(baseHref) ? path.slice(baseHref.length) : path.replace(/^\/+/, '');
                  var legacyTune = rel.match(/^tunes\/([^\/]+)(?:\/.*)?$/i);
                  if (legacyTune) {
                    rel = 'tune/' + legacyTune[1];
                  } else if (/^open(?:\/index\.html|\/)?$/i.test(rel)) {
                    rel = 'open';
                  } else if (/^letters\.html$/i.test(rel)) {
                    rel = 'letters';
                  }
                  var target = baseHref + rel + (location.search || '') + (location.hash || '');
                  try { sessionStorage.setItem('pt:redirect', target); } catch (e) {}
                  location.replace(baseHref);
                })();
              </script>
            </head>
            <body></body>
            </html>
            """;
    }

    [GeneratedRegex("""<base\s+href="[^"]*"\s*/?>""", RegexOptions.IgnoreCase)]
    private static partial Regex BaseTagPattern();
}
