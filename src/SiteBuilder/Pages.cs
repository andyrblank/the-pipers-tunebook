using System.Net;
using System.Text;
using System.Text.Json;

namespace PublicSite.SiteBuilder;

/// <summary>
/// The site's HTML. The sheet viewer and tune player share the reusable component markup, so their scripts
/// (sheet-view.js, tune-player.js) drive them unchanged. Every link is relative, so the site works from any folder.
/// </summary>
internal static class Pages
{
    public const string SiteName = "The Piper's Tunebook";
    private const string PlayIcon = """<svg class="m-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l13 8-13 8z"></path></svg>""";

    public static string E(string? text) => WebUtility.HtmlEncode(text ?? "");

    /// <summary>A whole page. <paramref name="root"/> is the relative path back to the site root ("", "../", "../../").</summary>
    public static string Layout(string root, string title, string body, IEnumerable<string>? scripts = null, string? description = null)
    {
        var html = new StringBuilder();
        html.Append($"""
            <!doctype html>
            <html lang="en">
            <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <title>{E(title)}</title>
            <meta name="description" content="{E(description ?? "Bagpipe tunes with the note names written above the music, free to play, print and share.")}">
            <link rel="icon" href="{root}assets/favicon.svg" type="image/svg+xml">
            <link rel="stylesheet" href="{root}assets/css/tokens.css">
            <link rel="stylesheet" href="{root}assets/css/layout.css">
            <link rel="stylesheet" href="{root}assets/css/muster.css">
            <link rel="stylesheet" href="{root}assets/css/tune.css">
            <link rel="stylesheet" href="{root}assets/css/site.css">
            </head>
            <body>
            <header class="site-header">
              <a class="site-header__name" href="{root}index.html">{SiteName}</a>
              <nav class="site-header__nav" aria-label="Site">
                <a href="{root}index.html">Tunes</a>
                <a href="{root}open/index.html">Open a .bww</a>
                <a href="{root}letters.html">The letters</a>
              </nav>
            </header>
            <main class="site-main">
            {body}
            </main>
            <footer class="site-footer">
              <p>Each tune is a public-domain melody in a setting shared under the licence shown on its page. The site's code is <a href="https://github.com/andyrblank/the-pipers-tunebook">MIT-licensed open source on GitHub</a>.
              Engraved by <a href="https://www.verovio.org/">Verovio</a>; chanter samples by <a href="https://freesound.org/people/IowaSpaceWizard/packs/29644/">IowaSpaceWizard</a> (CC0).</p>
            </footer>

            """);
        foreach (var script in scripts ?? []) html.Append($"""<script type="module" src="{root}assets/js/{script}"></script>""").Append('\n');
        html.Append("</body>\n</html>\n");
        return html.ToString();
    }

    public static string LettersKey() => """
        <p class="site-key">HG = High G &nbsp; HA = High A &nbsp; G = Low G &nbsp; A = Low A &nbsp; <strong class="site-key__dt">DT</strong> = D throw &nbsp; <strong class="site-key__dt">DS</strong> = D strike</p>
        """;

    /// <summary>
    /// The sheet viewer for one part: With letters and No letters, which is the same engraving with the letters hidden
    /// (m-sheet--plain), so both views share the pages.
    /// </summary>
    public static string SheetViewer(IEnumerable<string> pagesHtml)
    {
        var views = JsonSerializer.Serialize(new Dictionary<string, object>
        {
            ["letters"] = new { show = new[] { "letters" }, note = (string?)null, cls = (string?)null },
            ["plain"] = new { show = new[] { "letters" }, note = (string?)null, cls = "m-sheet--plain" },
        });
        var pages = string.Concat(pagesHtml.Select(p => $"""<figure class="m-sheet__page">{p}</figure>"""));
        return $"""
            <div class="m-sheetviewer" data-sheet-viewer data-view="letters" data-views="{E(views)}">
              <div class="m-sheetviewer__bar">
                <div class="m-seg" role="group" aria-label="Sheet view"><a class="m-seg__btn" href="?view=letters" aria-current="page">With letters</a><a class="m-seg__btn" href="?view=plain">No letters</a></div>
                <label class="m-check m-dim-toggle"><input type="checkbox" data-dim-toggle /> Dim paper</label>
              </div>
              <p class="m-sheetviewer__note" role="status" data-sheet-note hidden></p>
              <div class="m-sheet" data-sheet>
                <div class="m-sheet__col" data-version="letters">
                  {pages}
                </div>
              </div>
            </div>
            """;
    }

    /// <summary>The tune player dock markup.</summary>
    public static string Player(string root, IEnumerable<(int Id, string Title, int Tempo, string TimelineUrl)> sources)
    {
        var sourceList = sources.ToList();
        var baseBpm = sourceList.Count > 0 ? sourceList[0].Tempo : 80;
        var sourcesJson = JsonSerializer.Serialize(sourceList.Select(s => new { id = s.Id, title = s.Title, tempo = s.Tempo, timeline = s.TimelineUrl }),
            JsonSerializerOptions.Web);
        var samples = JsonSerializer.Serialize(new Dictionary<string, string>
        {
            ["LG"] = $"{root}assets/audio/bagpipe/Low-G.mp3", ["LA"] = $"{root}assets/audio/bagpipe/Low-A.mp3",
            ["B"] = $"{root}assets/audio/bagpipe/B.mp3", ["C"] = $"{root}assets/audio/bagpipe/C.mp3",
            ["D"] = $"{root}assets/audio/bagpipe/D.mp3", ["E"] = $"{root}assets/audio/bagpipe/E.mp3",
            ["F"] = $"{root}assets/audio/bagpipe/F.mp3", ["HG"] = $"{root}assets/audio/bagpipe/High-G.mp3",
            ["HA"] = $"{root}assets/audio/bagpipe/High-A.mp3",
        });
        return $"""
            <section class="m-mini m-tunedock" aria-label="Tune player" data-tune-player data-tune-dock data-sources="{E(sourcesJson)}" data-sample-urls="{E(samples)}">
              <div class="m-mini__row">
                <button class="m-play m-play--md" type="button" aria-label="Play">{PlayIcon}</button>
                <div class="m-mini__text">
                  <div class="m-mini__title">Play the tune</div>
                  <div class="m-mini__time" data-tune-status aria-live="polite" role="status">Ready</div>
                </div>
                <button class="m-btn m-btn--secondary m-tunedock__follow" type="button" data-tune-follow hidden>Follow the music</button>
                <div class="m-loop-sheet m-tunedock__panel" id="tune-more-panel" data-tune-panel data-open="false" role="group" aria-label="Tempo, drones and loop">
                  <div class="m-tunedock__tools" data-tune-controls>
                    <div class="m-tunedock__field">
                      <label for="tune-bpm">Tempo (BPM)</label>
                      <input id="tune-bpm" type="number" min="1" step="1" value="{baseBpm}" inputmode="numeric" data-tune-bpm />
                      <input type="range" aria-label="Tempo slider (BPM)" min="40" max="160" step="1" value="{Math.Clamp(baseBpm, 40, 160)}" data-tune-tempo />
                    </div>
                    <label class="m-tunedock__check" for="tune-drones"><input id="tune-drones" type="checkbox" checked data-tune-drones /> Drones</label>
                  </div>
                  <div class="m-tunedock__tools" data-tune-loop hidden>
                    <div class="m-tunedock__field"><label for="tune-loop-from">Loop from bar</label><select id="tune-loop-from" data-tune-loop-from></select></div>
                    <div class="m-tunedock__field"><label for="tune-loop-to">to bar</label><select id="tune-loop-to" data-tune-loop-to></select></div>
                  </div>
                  <p class="m-loop-sheet__hint">The chanter uses recorded bagpipe notes to help you learn the tune; the drones are synthesized. Samples by <a href="https://freesound.org/people/IowaSpaceWizard/packs/29644/" target="_blank" rel="noopener">IowaSpaceWizard (CC0)</a>.</p>
                </div>
                <button class="m-btn m-btn--secondary m-btn--icon m-btn--round m-tunedock__more" type="button" data-tune-more aria-label="More: tempo, drones and loop" aria-expanded="false" aria-controls="tune-more-panel"><svg class="m-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1"></circle><circle cx="12" cy="12" r="1"></circle><circle cx="12" cy="19" r="1"></circle></svg></button>
              </div>
              <noscript><p class="m-loop-sheet__hint">Playback needs JavaScript. Turn it on to hear the tune.</p></noscript>
            </section>
            """;
    }
}
