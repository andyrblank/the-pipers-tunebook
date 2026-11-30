using BwwRender.Engraving;
using BwwRender.Pdf;
using PublicSite.SiteBuilder;

namespace SiteBuilder.Tests;

public class OpenPageFilesTests
{
    private static string Repo([System.Runtime.CompilerServices.CallerFilePath] string here = "") =>
        Path.GetFullPath(Path.Combine(Path.GetDirectoryName(here)!, "..", ".."));

    private sealed class OnePageEngraver : IEngraver
    {
        public Task<EngraveResult> EngraveAsync(string mei, IReadOnlyList<EngraveLayout> layouts, CancellationToken ct = default) =>
            Task.FromResult(new EngraveResult(layouts.ToDictionary(l => l.Name, l => (IReadOnlyList<string>)["<svg viewBox=\"0 0 1 1\"/>"]), ""));
    }

    private sealed class EmptyPdf : IPdfMaker
    {
        public byte[] Make(IReadOnlyList<string> svgPages, string? keyLine) => [];
    }

    private static string NewFolder() => Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"))).FullName;

    [Fact]
    public async Task The_engine_the_module_and_verovio_with_its_licences_land_in_the_open_folder()
    {
        var root = NewFolder();
        var browser = Directory.CreateDirectory(Path.Combine(root, "wwwroot")).FullName;
        Directory.CreateDirectory(Path.Combine(browser, "_framework"));
        File.WriteAllText(Path.Combine(browser, "_framework", "dotnet.js"), "//");
        File.WriteAllText(Path.Combine(browser, "bww-render.js"), "export {};");
        File.WriteAllText(Path.Combine(browser, "bww-render.js.br"), "br");
        File.WriteAllText(Path.Combine(browser, "index.html"), "stub");
        File.WriteAllText(Path.Combine(browser, "main.js"), "stub");
        var verovio = Directory.CreateDirectory(Path.Combine(root, "verovio-js")).FullName;
        string[] verovioFiles = ["verovio-module.mjs", "verovio.mjs", "VEROVIO-COPYING.txt", "VEROVIO-COPYING.LESSER.txt", "README.txt"];
        foreach (var name in verovioFiles) File.WriteAllText(Path.Combine(verovio, name), name);
        var output = Path.Combine(root, "site");

        var report = await new Builder(new BuildOptions { TuneFolders = [Path.Combine(Repo(), "samples")], Out = output, Web = Path.Combine(Repo(), "web"),
            Browser = browser, VerovioJs = verovio }, new OnePageEngraver(), new EmptyPdf()).BuildAsync();

        Assert.Empty(report.Warnings);
        var open = Path.Combine(output, "open");
        Assert.True(File.Exists(Path.Combine(open, "_framework", "dotnet.js")));
        Assert.True(File.Exists(Path.Combine(open, "bww-render.js")));
        Assert.True(File.Exists(Path.Combine(open, "bww-render.js.br")));
        Assert.False(File.Exists(Path.Combine(open, "main.js")));
        foreach (var name in verovioFiles) Assert.True(File.Exists(Path.Combine(open, "verovio", name)), name);
        Assert.Contains("data-ready=\"true\"", File.ReadAllText(Path.Combine(open, "index.html")));
    }

    [Fact]
    public async Task The_player_tempo_is_the_tunes_when_it_is_20_to_300_else_80()
    {
        var tunes = Directory.CreateDirectory(Path.Combine(NewFolder(), "tunes")).FullName;
        var folder = Directory.CreateDirectory(Path.Combine(tunes, "t")).FullName;
        File.WriteAllText(Path.Combine(folder, "tune.json"), """{ "title": "T", "melody": "Traditional", "setting": { "by": "A", "licence": "CC0-1.0" }, "parts": [ { "name": "Melody", "bww": ["t.bww"] }, { "name": "Fast", "bww": ["fast.bww"] } ] }""");
        File.WriteAllText(Path.Combine(folder, "t.bww"), "\"T\",(T,L,0,0,Times New Roman,16,700,0,0,18,0,0,0)\nTuneTempo,500\n& sharpf sharpc 3_4 gg E_4 ! gg LA_2 Cr_8 LAl_8 !t\n");
        File.WriteAllText(Path.Combine(folder, "fast.bww"), "\"T\",(T,L,0,0,Times New Roman,16,700,0,0,18,0,0,0)\nTuneTempo,120\n& sharpf sharpc 3_4 gg E_4 ! gg LA_2 Cr_8 LAl_8 !t\n");
        var output = Path.Combine(Path.GetDirectoryName(tunes)!, "site");

        var report = await new Builder(new BuildOptions { TuneFolders = [tunes], Out = output, Web = Path.Combine(Repo(), "web") },
            new OnePageEngraver(), new EmptyPdf()).BuildAsync();

        Assert.Empty(report.Problems);
        Assert.Contains("&quot;tempo&quot;:80,", File.ReadAllText(Path.Combine(output, "tunes", "t", "index.html")));
        Assert.Contains("&quot;tempo&quot;:120,", File.ReadAllText(Path.Combine(output, "tunes", "t", "fast.html")));
    }
}
