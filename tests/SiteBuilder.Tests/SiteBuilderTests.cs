using System.Text;
using System.Text.Json;
using BwwRender;
using BwwRender.Engraving;
using BwwRender.Pdf;
using PublicSite.SiteBuilder;

namespace SiteBuilder.Tests;

public class TuneFileTests
{
    private static string Repo([System.Runtime.CompilerServices.CallerFilePath] string here = "") =>
        Path.GetFullPath(Path.Combine(Path.GetDirectoryName(here)!, "..", ".."));

    private const string SimpleBww = "\"T\",(T,L,0,0,Times New Roman,16,700,0,0,18,0,0,0)\n& sharpf sharpc 4_4 I! A_4 B_4 C_4 D_4 !I\n";

    private static string NewTune(object json, string bww = SimpleBww)
    {
        var folder = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"), "a-tune")).FullName;
        File.WriteAllText(Path.Combine(folder, "tune.json"), JsonSerializer.Serialize(json));
        File.WriteAllText(Path.Combine(folder, "a-tune.bww"), bww);
        return folder;
    }

    [Fact]
    public void The_samples_all_load()
    {
        var problems = new List<string>();
        var tunes = TuneFiles.LoadAll(Path.Combine(Repo(), "samples"), problems);

        Assert.Empty(problems);
        Assert.Equal(4, tunes.Count);
        Assert.All(tunes, t => Assert.True(t.File.Sample));
    }

    [Fact]
    public void The_demo_two_part_tune_loads()
    {
        var problems = new List<string>();
        var tunes = TuneFiles.LoadAll(Path.Combine(Repo(), "tunes"), problems);

        Assert.Empty(problems);
        var cork = Assert.Single(tunes, t => t.Slug == "boys-from-the-county-cork");
        Assert.Equal(2, cork.Parts.Count);
    }

    [Fact]
    public void A_tune_without_melody_or_setting_loads_under_good_faith_disclaimer()
    {
        var problems = new List<string>();
        var minimal = new { title = "A Tune", type = "March", parts = new[] { new { name = "Melody", bww = new[] { "a-tune.bww" } } } };

        var loaded = TuneFiles.Load(NewTune(minimal), problems);

        Assert.NotNull(loaded);
        Assert.Empty(problems);
    }

    [Fact]
    public void A_tune_with_bwwm_loads_its_parts()
    {
        var folder = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"), "multi-tune")).FullName;
        var xml = BwwmWriter.Write([
            new BwwmPartInput("piper-1", "Piper 1", null, 1, SimpleBww),
            new BwwmPartInput("piper-2", "Piper 2", null, 2, SimpleBww),
        ]);
        File.WriteAllText(Path.Combine(folder, "demo.bwwm"), xml);
        File.WriteAllText(Path.Combine(folder, "tune.json"), """{ "title": "Multi", "bwwm": "demo.bwwm" }""");
        var problems = new List<string>();

        var loaded = TuneFiles.Load(folder, problems);

        Assert.NotNull(loaded);
        Assert.Empty(problems);
        Assert.NotNull(loaded.BwwmPath);
        Assert.Equal(2, loaded.Parts.Count);
    }

    [Fact]
    public void A_tune_with_both_bwwm_and_parts_is_refused()
    {
        var folder = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"), "both-tune")).FullName;
        File.WriteAllText(Path.Combine(folder, "demo.bwwm"), BwwmWriter.Write([new BwwmPartInput("p1", "P1", null, 1, SimpleBww)]));
        File.WriteAllText(Path.Combine(folder, "a.bww"), SimpleBww);
        File.WriteAllText(Path.Combine(folder, "tune.json"), """{ "title": "Both", "bwwm": "demo.bwwm", "parts": [{ "name": "P1", "bww": ["a.bww"] }] }""");
        var problems = new List<string>();

        Assert.Null(TuneFiles.Load(folder, problems));
        Assert.Contains(problems, p => p.Contains("either \"bwwm\" or \"parts\""));
    }

    [Fact]
    public void A_bww_outside_the_tune_folder_is_refused()
    {
        var problems = new List<string>();
        var tune = new { title = "A Tune", parts = new[] { new { name = "Melody", bww = new[] { "../../elsewhere.bww" } } } };

        Assert.Null(TuneFiles.Load(NewTune(tune), problems));
        Assert.Contains(problems, p => p.Contains("inside the tune's folder"));
    }

    [Fact]
    public void An_unknown_field_is_refused()
    {
        var problems = new List<string>();
        var tune = new { title = "A Tune", typoField = "x", parts = new[] { new { name = "Melody", bww = new[] { "a-tune.bww" } } } };

        Assert.Null(TuneFiles.Load(NewTune(tune), problems));
        Assert.NotEmpty(problems);
    }
}

public class BuilderTests
{
    private static string Repo([System.Runtime.CompilerServices.CallerFilePath] string here = "") =>
        Path.GetFullPath(Path.Combine(Path.GetDirectoryName(here)!, "..", ".."));

    /// <summary>Draws one note per layout, with the ids Verovio would give it, so the builder runs without Verovio.</summary>
    private sealed class FakeEngraver : IEngraver
    {
        public Task<EngraveResult> EngraveAsync(string mei, IReadOnlyList<EngraveLayout> layouts, CancellationToken ct = default) =>
            Task.FromResult(new EngraveResult(layouts.ToDictionary(l => l.Name,
                l => (IReadOnlyList<string>)[$"""<svg viewBox="0 0 100 50"><desc>Engraved by Verovio</desc><g id="n1" class="note"/><g class="verse"><text>{l.Name}</text></g></svg>"""]), ""));
    }

    private sealed class FakePdf : IPdfMaker
    {
        public byte[] Make(IReadOnlyList<string> svgPages, string? keyLine) => "%PDF-fake"u8.ToArray();
    }

    private static async Task<(BuildReport Report, string Out)> BuildSamples(string? contact = null, string baseHref = "/")
    {
        var output = Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"), "site");
        var options = new BuildOptions
        {
            TuneFolders = [Path.Combine(Repo(), "samples")],
            Out = output,
            BaseHref = baseHref,
            Contact = contact ?? CommandLine.DefaultContact,
        };
        return (await new Builder(options, new FakeEngraver(), new FakePdf()).BuildAsync(), output);
    }

    [Fact]
    public async Task Builds_to_the_default_site_folder_under_the_project_root()
    {
        var project = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"))).FullName;
        var options = new BuildOptions
        {
            TuneFolders = [Path.Combine(Repo(), "samples")],
            Out = "site",
            ProjectRoot = project,
        };

        var report = await new Builder(options, new FakeEngraver(), new FakePdf()).BuildAsync();

        Assert.Empty(report.Problems);
        Assert.True(File.Exists(Path.Combine(project, "site", "index.html")));
        Assert.True(File.Exists(Path.Combine(project, "site", "data", "catalog.json")));
    }

    [Fact]
    public async Task Builds_to_a_safe_custom_output_folder()
    {
        var project = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"))).FullName;
        var output = Path.Combine(project, "published", "site");
        var options = new BuildOptions
        {
            TuneFolders = [Path.Combine(Repo(), "samples")],
            Out = output,
            ProjectRoot = project,
        };

        var report = await new Builder(options, new FakeEngraver(), new FakePdf()).BuildAsync();

        Assert.Empty(report.Problems);
        Assert.True(File.Exists(Path.Combine(output, "index.html")));
    }

    [Fact]
    public async Task Refuses_to_clear_the_project_root()
    {
        var project = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"))).FullName;
        var sentinel = Path.Combine(project, "keep.txt");
        File.WriteAllText(sentinel, "keep project contents");
        var options = new BuildOptions { ProjectRoot = project, Out = project };

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => new Builder(options, new FakeEngraver(), new FakePdf()).BuildAsync());

        Assert.Contains("project root", error.Message);
        Assert.Equal("keep project contents", File.ReadAllText(sentinel));
    }

    [Fact]
    public async Task Refuses_to_clear_a_folder_that_contains_the_project_root()
    {
        var parent = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"))).FullName;
        var project = Directory.CreateDirectory(Path.Combine(parent, "public-site")).FullName;
        var sentinel = Path.Combine(parent, "keep.txt");
        File.WriteAllText(sentinel, "keep parent contents");
        var options = new BuildOptions { ProjectRoot = project, Out = parent };

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => new Builder(options, new FakeEngraver(), new FakePdf()).BuildAsync());

        Assert.Contains("project root", error.Message);
        Assert.Equal("keep parent contents", File.ReadAllText(sentinel));
    }

    [Fact]
    public async Task Refuses_to_clear_a_configured_source_folder()
    {
        var project = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"))).FullName;
        var source = Directory.CreateDirectory(Path.Combine(project, "app")).FullName;
        var sentinel = Path.Combine(source, "keep.txt");
        File.WriteAllText(sentinel, "keep source contents");
        var options = new BuildOptions { ProjectRoot = project, Out = source, App = source };

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => new Builder(options, new FakeEngraver(), new FakePdf()).BuildAsync());

        Assert.Contains("build input", error.Message);
        Assert.Equal("keep source contents", File.ReadAllText(sentinel));
    }

    private static async Task<(BuildReport Report, string Out, string TuneFile)> BuildBww(params byte[][] contents)
    {
        var root = Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"));
        string? firstTuneFile = null;
        for (var i = 0; i < contents.Length; i++)
        {
            var slug = $"tune-{i + 1}";
            var folder = Directory.CreateDirectory(Path.Combine(root, "tunes", slug)).FullName;
            File.WriteAllText(Path.Combine(folder, "tune.json"), $$"""{ "title": "Tune {{i + 1}}", "parts": [{ "name": "Melody", "bww": ["{{slug}}.bww"] }] }""");
            var tuneFile = Path.Combine(folder, $"{slug}.bww");
            File.WriteAllBytes(tuneFile, contents[i]);
            firstTuneFile ??= tuneFile;
        }
        var output = Path.Combine(root, "site");
        var options = new BuildOptions { TuneFolders = [Path.Combine(root, "tunes")], Out = output };
        var report = await new Builder(options, new FakeEngraver(), new FakePdf()).BuildAsync();
        return (report, output, firstTuneFile!);
    }

    private const string MinimalBww = "\"Tune\",(T,L,0,0,Times New Roman,16,700,0,0,18,0,0,0)\n& sharpf sharpc 4_4 I! LA_4 B_4 C_4 D_4 !I\n";

    [Fact]
    public async Task Accepts_a_decoded_bww_under_the_text_limit()
    {
        var maxChars = BwwLimitOptions.Default.MaxBwwChars;
        var text = MinimalBww + new string(' ', maxChars - 1 - MinimalBww.Length);
        var (report, _, _) = await BuildBww(Encoding.UTF8.GetBytes(text));

        Assert.Empty(report.Problems);
        Assert.Equal(1, report.Tunes);
    }

    [Fact]
    public async Task Reports_an_oversized_bww_and_continues_building()
    {
        var maxChars = BwwLimitOptions.Default.MaxBwwChars;
        var text = MinimalBww + new string(' ', maxChars + 1 - MinimalBww.Length);
        var (report, site, _) = await BuildBww(Encoding.UTF8.GetBytes(text), Encoding.UTF8.GetBytes(MinimalBww));

        Assert.Contains(report.Problems, problem => problem.Contains("too large", StringComparison.OrdinalIgnoreCase));
        Assert.Equal(1, report.Tunes);
        Assert.True(File.Exists(Path.Combine(site, "data", "tunes", "tune-2", "tune.json")));
    }

    [Fact]
    public async Task Rejects_a_file_over_the_bounded_read_size_before_decoding()
    {
        var maxBytes = BwwLimitOptions.Default.MaxBwwChars * 4L + 4;
        var (report, _, _) = await BuildBww(new byte[checked((int)maxBytes + 1)]);

        Assert.Contains(report.Problems, problem => problem.Contains("too large to read safely", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task Accepts_a_valid_windows_1252_bww()
    {
        var encoded = Encoding.Latin1.GetBytes(MinimalBww.Replace("Tune", "Café", StringComparison.Ordinal));
        var (report, _, _) = await BuildBww(encoded);

        Assert.Empty(report.Problems);
        Assert.Equal(1, report.Tunes);
    }

    [Fact]
    public async Task Builds_catalog_and_tune_data_for_every_sample_plus_404_redirect()
    {
        var (report, site) = await BuildSamples(contact: "mailto:pipers@example.org", baseHref: "/tunebook/");

        Assert.Empty(report.Problems);
        Assert.Equal(4, report.Tunes);

        var catalogText = File.ReadAllText(Path.Combine(site, "data", "catalog.json"));
        using var doc = JsonDocument.Parse(catalogText);
        var root = doc.RootElement;
        Assert.Equal("The Piper's Tunebook", root.GetProperty("siteName").GetString());
        Assert.Equal("mailto:pipers@example.org", root.GetProperty("contact").GetString());
        Assert.Contains("good faith", root.GetProperty("disclaimer").GetString());
        var layouts = root.GetProperty("layouts");
        foreach (var key in new[] { "desktop", "phone", "print", "scoreDesktop", "scorePhone", "scorePrint" })
            Assert.True(layouts.TryGetProperty(key, out _), $"Missing layout '{key}'");

        foreach (var slug in new[] { "amazing-grace", "auld-lang-syne", "barren-rocks-of-aden", "campbells-are-coming" })
        {
            Assert.Contains(slug, catalogText);
            var dir = Path.Combine(site, "data", "tunes", slug);
            Assert.True(File.Exists(Path.Combine(dir, "tune.json")));
            Assert.True(File.Exists(Path.Combine(dir, "1-desktop.svg")));
            Assert.True(File.Exists(Path.Combine(dir, "1-phone.svg")));
            Assert.True(File.Exists(Path.Combine(dir, "1.timeline.json")));
            Assert.True(File.Exists(Path.Combine(dir, "1-letters.pdf")));
            Assert.True(File.Exists(Path.Combine(dir, "1-no-letters.pdf")));
            Assert.True(File.Exists(Path.Combine(dir, $"{slug}.bww")));
        }

        var desktop = File.ReadAllText(Path.Combine(site, "data", "tunes", "amazing-grace", "1-desktop.svg"));
        var phone = File.ReadAllText(Path.Combine(site, "data", "tunes", "amazing-grace", "1-phone.svg"));
        Assert.Contains("""id="m1-n1" """.Trim(), desktop);
        Assert.Contains("""id="m1p-n1" """.Trim(), phone);
        Assert.DoesNotContain("Engraved by Verovio", desktop);

        var notFound = File.ReadAllText(Path.Combine(site, "404.html"));
        Assert.Contains("pt:redirect", notFound);
        Assert.Contains("/tunebook/", notFound);
        Assert.Contains("tunes\\/", notFound);
    }

    [Fact]
    public async Task Builds_bwwm_and_pre_engraved_stacked_score_for_boys_from_the_county_cork()
    {
        var output = Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"), "site");
        var options = new BuildOptions { TuneFolders = [Path.Combine(Repo(), "tunes")], Out = output };

        var report = await new Builder(options, new FakeEngraver(), new FakePdf()).BuildAsync();

        Assert.Empty(report.Problems);
        var dir = Path.Combine(output, "data", "tunes", "boys-from-the-county-cork");
        Assert.True(File.Exists(Path.Combine(dir, "boys-from-the-county-cork.bwwm")));
        Assert.True(File.Exists(Path.Combine(dir, "score-1-2-desktop.svg")));
        Assert.True(File.Exists(Path.Combine(dir, "score-1-2-phone.svg")));
        Assert.True(File.Exists(Path.Combine(dir, "score-1-2-letters.pdf")));
        Assert.True(File.Exists(Path.Combine(dir, "score-1-2-no-letters.pdf")));
        Assert.Contains("""id="k-n1" """.Trim(), File.ReadAllText(Path.Combine(dir, "score-1-2-desktop.svg")));
    }

    [Fact]
    public async Task A_tune_with_a_problem_stops_the_build_before_anything_is_written()
    {
        var root = Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"));
        var folder = Directory.CreateDirectory(Path.Combine(root, "tunes", "bad")).FullName;
        File.WriteAllText(Path.Combine(folder, "tune.json"), """{ "title": "Bad", "parts": [] }""");
        var output = Path.Combine(root, "site");

        var report = await new Builder(new BuildOptions { TuneFolders = [Path.Combine(root, "tunes")], Out = output },
            new FakeEngraver(), new FakePdf()).BuildAsync();

        Assert.NotEmpty(report.Problems);
        Assert.False(Directory.Exists(output));
    }
}
