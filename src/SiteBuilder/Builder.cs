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
    /// <summary>The site's static files (css, js, fonts, audio): <c>web/</c>.</summary>
    public string Web { get; init; } = "web";
    /// <summary>BwwRender.Browser's published <c>wwwroot</c> (with <c>_framework/</c>), for the Open page. Optional.</summary>
    public string? Browser { get; init; }
    /// <summary>The <c>dist</c> folder of the verovio npm package (6.4.1), for the Open page. Optional.</summary>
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

    /// <summary>The engraver: native Verovio in the worker process that sits next to this program.</summary>
    /// <exception cref="VerovioNotFoundException">Verovio or the worker could not be found; the message says how to fix that.</exception>
    public static IEngraver CreateEngraver(BuildOptions o)
    {
        var verovio = VerovioLocator.Resolve(o.VerovioData, o.VerovioLibrary, Environment.GetEnvironmentVariable,
            Directory.GetCurrentDirectory(), BuildInfo.BwwRenderRoot);
        if (!File.Exists(VerovioLocator.WorkerPath))
            throw new VerovioNotFoundException($"The engraving worker '{VerovioLocator.WorkerPath}' is missing; build the site builder again (dotnet build).");
        // Started through 'dotnet site-builder.dll' or the apphost: the worker's .dll needs the dotnet host.
        var host = Path.GetFileNameWithoutExtension(Environment.ProcessPath) == "dotnet" ? Environment.ProcessPath! : "dotnet";
        return new NativeWorkerEngraver(new NativeWorkerOptions(VerovioLocator.WorkerPath, verovio.Data, verovio.Library, TimeoutSeconds: 120, Dotnet: host));
    }

    public async Task<BuildReport> BuildAsync(CancellationToken ct = default)
    {
        var projectRoot = Path.GetFullPath(options.ProjectRoot ?? Directory.GetCurrentDirectory());
        var output = ValidateOutputPath(options.Out, projectRoot,
            options.TuneFolders.Append(options.Web).Concat([options.Browser, options.VerovioJs, options.VerovioData, options.VerovioLibrary])
                .Where(path => !string.IsNullOrWhiteSpace(path)).Select(path => path!));
        var problems = new List<string>();
        var warnings = new List<string>();
        var tunes = options.TuneFolders.SelectMany(f => TuneFiles.LoadAll(f, problems)).ToList();
        foreach (var dupe in tunes.GroupBy(t => t.Slug).Where(g => g.Count() > 1))
            problems.Add($"Two tunes use the slug '{dupe.Key}'.");
        if (problems.Count > 0) return new BuildReport(0, 0, problems, warnings);

        if (Directory.Exists(output)) Directory.Delete(output, recursive: true);
        Directory.CreateDirectory(output);
        CopyDirectory(options.Web, Path.Combine(output, "assets"));

        var built = new List<(LoadedTune Tune, string Href)>();
        var pages = 0;
        foreach (var tune in tunes.OrderBy(t => t.File.Title, StringComparer.OrdinalIgnoreCase))
        {
            var before = problems.Count;
            var written = await BuildTuneAsync(output, tune, problems, warnings, ct);
            if (problems.Count == before)
            {
                built.Add((tune, $"tunes/{tune.Slug}/index.html"));
                pages += written;
            }
        }

        Write(output, "index.html", Pages.Layout("", Pages.SiteName, Catalog(built), ["catalog.js"]));
        Write(output, "letters.html", Pages.Layout("", $"The letters - {Pages.SiteName}", LettersPage()));
        BuildOpenPage(output, warnings);
        return new BuildReport(built.Count, pages + 3, problems, warnings);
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

    private async Task<int> BuildTuneAsync(string output, LoadedTune tune, List<string> problems, List<string> warnings, CancellationToken ct)
    {
        var folder = Path.Combine(output, "tunes", tune.Slug);
        Directory.CreateDirectory(folder);
        var sourceId = 0;
        var partPages = new List<(string Name, string File, string Html)>();
        foreach (var (part, paths) in tune.Parts)
        {
            var sheetPages = new List<string>();
            var sources = new List<(int Id, string Title, int Tempo, string TimelineUrl)>();
            var downloads = new StringBuilder();
            foreach (var path in paths)
            {
                sourceId++;
                var name = $"{tune.Slug}/{Path.GetFileName(path)}";
                byte[] bytes;
                try
                {
                    using var input = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
                    if (input.Length > MaxBwwFileBytes)
                    {
                        problems.Add($"{name}: file is too large to read safely ({input.Length} bytes; maximum is {MaxBwwFileBytes} bytes).");
                        continue;
                    }

                    bytes = new byte[checked((int)input.Length)];
                    input.ReadExactly(bytes);
                }
                catch (IOException ex)
                {
                    problems.Add($"{name}: could not read the file: {ex.Message}");
                    continue;
                }

                var text = BwwText.Decode(bytes, out _);
                if (text is null) { problems.Add($"{name}: not a text file."); continue; }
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
                sheetPages.Add(desktop + phone);

                var stem = $"{sourceId}";
                File.WriteAllText(Path.Combine(folder, $"{stem}.timeline.json"), JsonSerializer.Serialize(sheets.Timeline, JsonSerializerOptions.Web), Utf8);
                File.WriteAllBytes(Path.Combine(folder, $"{stem}-letters.pdf"), pdf.Make(sheets.PrintLetters, Letters.KeyLine));
                File.WriteAllBytes(Path.Combine(folder, $"{stem}-no-letters.pdf"), pdf.Make(sheets.PrintPlain, null));
                File.Copy(path, Path.Combine(folder, Path.GetFileName(path)), overwrite: true);
                sources.Add((sourceId, title, PlayerTempo.For(music.Tempo), $"{stem}.timeline.json"));
                var prefix = paths.Count > 1 ? $"{Pages.E(title)}: " : "";
                downloads.Append($"""<li>{prefix}<a href="{stem}-letters.pdf">PDF with letters</a> · <a href="{stem}-no-letters.pdf">PDF, no letters</a> · <a href="{Uri.EscapeDataString(Path.GetFileName(path))}" download>.bww file</a></li>""");
            }

            var file = partPages.Count == 0 ? "index.html" : $"{Slug(part.Name)}.html";
            partPages.Add((part.Name, file, PartBody(sheetPages, sources, downloads.ToString())));
        }

        foreach (var (name, file, body) in partPages)
        {
            var switcher = partPages.Count < 2 ? "" :
                $"""<nav class="m-seg site-parts" aria-label="Part">{string.Concat(partPages.Select(p => $"""<a class="m-seg__btn" href="{p.File}"{(p.File == file ? " aria-current=\"page\"" : "")}>{Pages.E(p.Name)}</a>"""))}</nav>""";
            var page = Pages.Layout("../../", $"{tune.File.Title}{(partPages.Count > 1 ? $" ({name})" : "")} - {Pages.SiteName}",
                TuneHead(tune) + switcher + body, ["sheet-view.js", "tune-player.js"],
                $"{tune.File.Title}, bagpipe sheet music with the note names written in. Free to play, print and share.");
            File.WriteAllText(Path.Combine(folder, file), page, Utf8);
        }

        return partPages.Count;
    }

    private static string TuneHead(LoadedTune tune)
    {
        var f = tune.File;
        var (licence, url) = TuneFiles.Licences[f.Setting.Licence];
        var facts = new[] { f.Type, f.Composer }.Where(s => !string.IsNullOrWhiteSpace(s));
        return $"""
            <div class="site-tune-head">
              <p class="site-crumb"><a href="../../index.html">All tunes</a></p>
              <h1>{Pages.E(f.Title)}</h1>
              <p class="site-facts">{Pages.E(string.Join(" · ", facts))}</p>
              {(f.Sample ? """<p class="site-sample">A sample tune, used to build the site before its real tunes are checked.</p>""" : "")}
            </div>
            """ + Pages.LettersKey() + $"""
            <details class="site-rights">
              <summary>Who may use this tune</summary>
              <p>Melody: {Pages.E(f.Melody)}</p>
              <p>Setting by {Pages.E(f.Setting.By)}, shared under <a href="{url}">{licence}</a>{(string.IsNullOrWhiteSpace(f.Setting.Source) ? "" : $"; from {Pages.E(f.Setting.Source)}")}.</p>
            </details>
            """;
    }

    private static string PartBody(List<string> sheetPages, List<(int, string, int, string)> sources, string downloads) =>
        Pages.SheetViewer(sheetPages) +
        $"""<ul class="site-downloads">{downloads}</ul>""" +
        Pages.Player("../../", sources);

    private static string Catalog(List<(LoadedTune Tune, string Href)> tunes)
    {
        var rows = string.Concat(tunes.Select(t => $"""
            <li class="site-catalog__row" data-search="{Pages.E($"{t.Tune.File.Title} {t.Tune.File.Type} {t.Tune.File.Composer}".ToLowerInvariant())}">
              <a href="{t.Href}"><strong>{Pages.E(t.Tune.File.Title)}</strong></a>
              <span class="site-catalog__facts">{Pages.E(string.Join(" · ", new[] { t.Tune.File.Type, t.Tune.File.Composer }.Where(s => !string.IsNullOrWhiteSpace(s))))}</span>
            </li>
            """));
        var empty = tunes.Count == 0 ? """<p>No tunes yet.</p>""" : "";
        return $"""
            <h1>Bagpipe tunes with the letters</h1>
            <p class="site-lede">Every tune has the note name written above each melody note, a player that follows the music, and PDFs to print.
            Have a .bww file of your own? <a href="open/index.html">Open it here</a>; it never leaves your computer.</p>
            <label class="site-search"><span>Search the tunes</span><input type="search" data-catalog-search placeholder="Title, type or composer" autocomplete="off"></label>
            {empty}<ul class="site-catalog" data-catalog>{rows}</ul>
            <p class="site-catalog__none" data-catalog-none hidden>No tune matches.</p>
            <p class="site-more">Looking for more? The <a href="https://bagpipetunes.intertechnics.com/">Bagpipe Player collection</a> has thousands of .bww files; open any of them on this site's <a href="open/index.html">Open a .bww</a> page.</p>
            """;
    }

    private static string LettersPage() => $"""
        <h1>The letters</h1>
        <p class="site-lede">The name of each melody note is written above it, so you can play a tune without reading the staff.</p>
        {Pages.LettersKey()}
        <ul>
          <li>G and A are Low G and Low A; HG and HA are High G and High A. B, C, D, E and F are the notes between.</li>
          <li><strong>DT</strong> (in red) is a D throw: a D played with the throw gracenotes, Low G up to C.</li>
          <li><strong>DS</strong> (in red) is a D strike: a D with gracenotes from High G down to Low G.</li>
          <li>Gracenotes (the small notes) have no letters. A tied note gets its letter again.</li>
        </ul>
        """;

    private void BuildOpenPage(string output, List<string> warnings)
    {
        var open = Path.Combine(output, "open");
        Directory.CreateDirectory(open);
        var ready = options.Browser is not null && options.VerovioJs is not null;
        if (options.Browser is not null) CopyDirectory(options.Browser, open, skip: ["index.html", "main.js"]);
        else warnings.Add("No --browser: the Open page is built without its WebAssembly engine.");
        if (options.VerovioJs is not null)
        {
            // verovio-module.mjs, verovio.mjs, the licence texts and the README that native/fetch-verovio-js.sh puts together.
            CopyDirectory(options.VerovioJs, Path.Combine(open, "verovio"));
        }
        else warnings.Add("No --verovio-js: the Open page is built without Verovio.");

        var layouts = JsonSerializer.Serialize(new Dictionary<string, IReadOnlyDictionary<string, object>>
        {
            ["desktop"] = MusicLayouts.DesktopLayout().Options,
            ["phone"] = MusicLayouts.PhoneLayout().Options,
            ["print"] = MusicLayouts.PrintLayout().Options,
        });
        var body = $"""
            <h1>Open a .bww</h1>
            <p class="site-lede">Choose a .bww file from your computer to see it with the letters and hear it played.
            <strong>The file stays on your computer</strong>: everything happens in this browser tab, and nothing is uploaded.</p>
            <div class="site-open" data-open-bww data-ready="{(ready ? "true" : "false")}" data-layouts="{Pages.E(layouts)}">
              <label class="site-open__pick m-btn m-btn--primary"><input type="file" accept=".bww,.BWW,text/plain" data-open-file> Choose a .bww file</label>
              <p class="site-open__status" data-open-status role="status" aria-live="polite">{(ready ? "The music engine loads when you choose a file (about 3 MB, once)." : "This copy of the site was built without the music engine.")}</p>
              <ul class="site-open__problems" data-open-problems hidden></ul>
              <div data-open-result hidden>
                <h2 data-open-title></h2>
                {Pages.LettersKey()}
                <p><button class="m-btn m-btn--secondary" type="button" data-open-print>Print with letters</button></p>
                <div data-open-sheet></div>
                <div data-open-player></div>
              </div>
            </div>
            <template data-open-sheet-template>{Pages.SheetViewer([])}</template>
            <template data-open-player-template>{Pages.Player("../", [])}</template>
            """;
        Write(output, "open/index.html", Pages.Layout("../", $"Open a .bww - {Pages.SiteName}", body, ["sheet-view.js", "tune-player.js", "open.js"],
            "Open a .bww bagpipe tune from your computer and see it with the note names written in. Nothing is uploaded."));
    }

    private void Write(string output, string relative, string html)
    {
        var path = Path.Combine(output, relative);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, html, Utf8);
    }

    internal static string Slug(string text) => NonWord().Replace(text.ToLowerInvariant(), "-").Trim('-') is { Length: > 0 } s ? s : "part";

    [GeneratedRegex("[^a-z0-9]+")]
    private static partial Regex NonWord();

    private static void CopyDirectory(string from, string to, IReadOnlyCollection<string>? skip = null)
    {
        foreach (var file in Directory.EnumerateFiles(from, "*", SearchOption.AllDirectories))
        {
            var relative = Path.GetRelativePath(from, file);
            // A skipped file goes with its precompressed copies (index.html.br, index.html.gz), which a host would serve instead.
            if (skip is not null && skip.Any(s => relative == s || relative.StartsWith(s + ".", StringComparison.Ordinal))) continue;
            var target = Path.Combine(to, relative);
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            File.Copy(file, target, overwrite: true);
        }
    }
}
