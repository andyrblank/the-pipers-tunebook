using System.Text;
using System.Text.Json;
using BwwRender;
using BwwRender.Engraving;
using PublicSite.SiteBuilder;

namespace SiteBuilder.Tests;

public class TuneFileTests
{
    private static string Repo([System.Runtime.CompilerServices.CallerFilePath] string here = "") =>
        Path.GetFullPath(Path.Combine(Path.GetDirectoryName(here)!, "..", ".."));

    private static string NewTune(object json, string bww = "\"T\",(T,L,0,0,Times New Roman,16,700,0,0,18,0,0,0)\n& sharpf sharpc 4_4 I! A_4 B_4 C_4 D_4 !I\n")
    {
        var folder = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"), "a-tune")).FullName;
        File.WriteAllText(Path.Combine(folder, "tune.json"), JsonSerializer.Serialize(json));
        File.WriteAllText(Path.Combine(folder, "a-tune.bww"), bww);
        return folder;
    }

    private static object Good(string licence = "CC0-1.0", string melody = "Traditional", string by = "A Piper") => new
    {
        title = "A Tune", melody, setting = new { by, licence }, parts = new[] { new { name = "Melody", bww = new[] { "a-tune.bww" } } },
    };

    [Fact]
    public void The_samples_all_load_with_their_rights()
    {
        var problems = new List<string>();
        var tunes = TuneFiles.LoadAll(Path.Combine(Repo(), "samples"), problems);

        Assert.Empty(problems);
        Assert.Equal(4, tunes.Count);
        Assert.All(tunes, t => Assert.Equal("CC0-1.0", t.File.Setting.Licence));
        Assert.All(tunes, t => Assert.True(t.File.Sample));
    }

    [Theory]
    [InlineData("CC0-1.0")]
    [InlineData("CC-BY-4.0")]
    public void A_tune_with_an_open_licence_loads(string licence)
    {
        var problems = new List<string>();
        Assert.NotNull(TuneFiles.Load(NewTune(Good(licence)), problems));
        Assert.Empty(problems);
    }

    [Theory]
    [InlineData("", "Traditional", "A Piper", "setting.licence")]
    [InlineData("All rights reserved", "Traditional", "A Piper", "setting.licence")]
    [InlineData("CC-BY-NC-4.0", "Traditional", "A Piper", "setting.licence")]
    [InlineData("CC0-1.0", "", "A Piper", "melody")]
    [InlineData("CC0-1.0", "Traditional", "", "setting.by")]
    public void A_tune_without_clear_rights_is_refused(string licence, string melody, string by, string field)
    {
        var problems = new List<string>();
        Assert.Null(TuneFiles.Load(NewTune(Good(licence, melody, by)), problems));
        Assert.Contains(problems, p => p.Contains(field));
    }

    [Fact]
    public void A_bww_outside_the_tune_folder_is_refused()
    {
        var problems = new List<string>();
        var tune = new { title = "A Tune", melody = "Traditional", setting = new { by = "A", licence = "CC0-1.0" },
            parts = new[] { new { name = "Melody", bww = new[] { "../../elsewhere.bww" } } } };

        Assert.Null(TuneFiles.Load(NewTune(tune), problems));
        Assert.Contains(problems, p => p.Contains("inside the tune's folder"));
    }

    [Fact]
    public void An_unknown_field_is_refused_so_a_typo_in_the_rights_is_not_ignored()
    {
        var problems = new List<string>();
        var tune = new { title = "A Tune", melody = "Traditional", setting = new { by = "A", licence = "CC0-1.0", licnse = "x" },
            parts = new[] { new { name = "Melody", bww = new[] { "a-tune.bww" } } } };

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

    private static async Task<(BuildReport Report, string Out)> BuildSamples()
    {
        var output = Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"), "site");
        var options = new BuildOptions { TuneFolders = [Path.Combine(Repo(), "samples")], Out = output, Web = Path.Combine(Repo(), "web") };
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
            Web = Path.Combine(Repo(), "web"),
        };

        var report = await new Builder(options, new FakeEngraver(), new FakePdf()).BuildAsync();

        Assert.Empty(report.Problems);
        Assert.True(File.Exists(Path.Combine(project, "site", "index.html")));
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
            Web = Path.Combine(Repo(), "web"),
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
        var options = new BuildOptions { ProjectRoot = project, Out = project, Web = Path.Combine(project, "web") };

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
        var options = new BuildOptions { ProjectRoot = project, Out = parent, Web = Path.Combine(project, "web") };

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => new Builder(options, new FakeEngraver(), new FakePdf()).BuildAsync());

        Assert.Contains("project root", error.Message);
        Assert.Equal("keep parent contents", File.ReadAllText(sentinel));
    }

    [Fact]
    public async Task Refuses_to_clear_a_configured_source_folder()
    {
        var project = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"))).FullName;
        var source = Directory.CreateDirectory(Path.Combine(project, "web")).FullName;
        var sentinel = Path.Combine(source, "keep.txt");
        File.WriteAllText(sentinel, "keep source contents");
        var options = new BuildOptions { ProjectRoot = project, Out = source, Web = source };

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
            File.WriteAllText(Path.Combine(folder, "tune.json"), $$"""{ "title": "Tune {{i + 1}}", "melody": "Traditional", "setting": { "by": "A Piper", "licence": "CC0-1.0" }, "parts": [{ "name": "Melody", "bww": ["{{slug}}.bww"] }] }""");
            var tuneFile = Path.Combine(folder, $"{slug}.bww");
            File.WriteAllBytes(tuneFile, contents[i]);
            firstTuneFile ??= tuneFile;
        }
        var output = Path.Combine(root, "site");
        var options = new BuildOptions { TuneFolders = [Path.Combine(root, "tunes")], Out = output, Web = Path.Combine(Repo(), "web") };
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
        Assert.True(File.Exists(Path.Combine(site, "tunes", "tune-2", "index.html")));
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
    public async Task Builds_a_page_per_sample_tune_and_lists_them()
    {
        var (report, site) = await BuildSamples();

        Assert.Empty(report.Problems);
        Assert.Equal(4, report.Tunes);
        var index = File.ReadAllText(Path.Combine(site, "index.html"));
        foreach (var slug in new[] { "amazing-grace", "auld-lang-syne", "barren-rocks-of-aden", "campbells-are-coming" })
        {
            Assert.Contains($"tunes/{slug}/index.html", index);
            Assert.True(File.Exists(Path.Combine(site, "tunes", slug, "index.html")));
            Assert.True(File.Exists(Path.Combine(site, "tunes", slug, "1.timeline.json")));
            Assert.True(File.Exists(Path.Combine(site, "tunes", slug, "1-letters.pdf")));
            Assert.True(File.Exists(Path.Combine(site, "tunes", slug, $"{slug}.bww")));
        }
    }

    [Fact]
    public async Task A_tune_page_has_what_the_sheet_viewer_and_the_player_need()
    {
        var (_, site) = await BuildSamples();
        var page = File.ReadAllText(Path.Combine(site, "tunes", "amazing-grace", "index.html"));

        Assert.Contains("data-sheet-viewer", page);
        Assert.Contains("data-tune-player", page);
        Assert.Contains("1.timeline.json", page);
        Assert.Contains("""id="m1-n1" """.Trim(), page); // desktop ids carry the player's prefix
        Assert.Contains("""id="m1p-n1" """.Trim(), page); // and phone ones theirs
        Assert.DoesNotContain("Engraved by Verovio", page); // <desc> removed
        Assert.Contains("CC0 1.0", page);
        Assert.Contains("../../assets/js/tune-player.js", page);
        Assert.Contains("A sample tune", page);
    }

    [Fact]
    public async Task The_open_page_says_nothing_is_uploaded_and_has_the_player_and_sheet_templates()
    {
        var (report, site) = await BuildSamples();
        var page = File.ReadAllText(Path.Combine(site, "open", "index.html"));

        Assert.Contains("nothing is uploaded", page);
        Assert.Contains("data-open-sheet-template", page);
        Assert.Contains("data-open-player-template", page);
        Assert.Contains("pageWidth", page); // the site's Verovio layouts, so the Open page engraves the same way
        Assert.Contains(report.Warnings, w => w.Contains("--browser")); // built without the engine here
    }

    [Fact]
    public async Task A_tune_with_a_problem_stops_the_build_before_anything_is_written()
    {
        var root = Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"));
        var folder = Directory.CreateDirectory(Path.Combine(root, "tunes", "bad")).FullName;
        File.WriteAllText(Path.Combine(folder, "tune.json"), """{ "title": "Bad", "parts": [] }""");
        var output = Path.Combine(root, "site");

        var report = await new Builder(new BuildOptions { TuneFolders = [Path.Combine(root, "tunes")], Out = output, Web = Path.Combine(Repo(), "web") },
            new FakeEngraver(), new FakePdf()).BuildAsync();

        Assert.NotEmpty(report.Problems);
        Assert.False(Directory.Exists(output));
    }
}
