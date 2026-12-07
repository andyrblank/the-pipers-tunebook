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
    public async Task The_app_bundle_and_verovio_with_its_licences_land_in_the_site_root()
    {
        var root = NewFolder();
        var appDir = Directory.CreateDirectory(Path.Combine(root, "app-wwwroot")).FullName;
        Directory.CreateDirectory(Path.Combine(appDir, "_framework"));
        File.WriteAllText(Path.Combine(appDir, "_framework", "blazor.webassembly.js"), "//");
        File.WriteAllText(Path.Combine(appDir, "index.html"), "<!DOCTYPE html><html><head><base href=\"/\" /></head><body><div id=\"app\"></div></body></html>");
        File.WriteAllText(Path.Combine(appDir, "index.html.br"), "stale");
        File.WriteAllText(Path.Combine(appDir, "index.html.gz"), "stale");

        var verovio = Directory.CreateDirectory(Path.Combine(root, "verovio-js")).FullName;
        string[] verovioFiles = ["verovio-module.mjs", "verovio.mjs", "VEROVIO-COPYING.txt", "VEROVIO-COPYING.LESSER.txt", "README.txt"];
        foreach (var name in verovioFiles) File.WriteAllText(Path.Combine(verovio, name), name);
        var output = Path.Combine(root, "site");

        var report = await new Builder(new BuildOptions
        {
            TuneFolders = [Path.Combine(Repo(), "samples")],
            Out = output,
            App = appDir,
            BaseHref = "/tunebook/",
            VerovioJs = verovio,
        }, new OnePageEngraver(), new EmptyPdf()).BuildAsync();

        Assert.Empty(report.Problems);
        Assert.Empty(report.Warnings);
        Assert.True(File.Exists(Path.Combine(output, "_framework", "blazor.webassembly.js")));
        Assert.Contains("<base href=\"/tunebook/\" />", File.ReadAllText(Path.Combine(output, "index.html")));
        Assert.False(File.Exists(Path.Combine(output, "index.html.br")));
        Assert.False(File.Exists(Path.Combine(output, "index.html.gz")));
        Assert.True(File.Exists(Path.Combine(output, "404.html")));
        Assert.Contains("/tunebook/", File.ReadAllText(Path.Combine(output, "404.html")));
        foreach (var name in verovioFiles) Assert.True(File.Exists(Path.Combine(output, "verovio", name)), name);
        Assert.Contains("\"verovioReady\":true", File.ReadAllText(Path.Combine(output, "data", "catalog.json")));
    }

    [Fact]
    public async Task The_player_tempo_is_the_tunes_when_it_is_20_to_300_else_80()
    {
        var tunes = Directory.CreateDirectory(Path.Combine(NewFolder(), "tunes")).FullName;
        var folder = Directory.CreateDirectory(Path.Combine(tunes, "t")).FullName;
        File.WriteAllText(Path.Combine(folder, "tune.json"), """{ "title": "T", "parts": [ { "name": "Melody", "bww": ["t.bww"] }, { "name": "Fast", "bww": ["fast.bww"] } ] }""");
        File.WriteAllText(Path.Combine(folder, "t.bww"), "\"T\",(T,L,0,0,Times New Roman,16,700,0,0,18,0,0,0)\nTuneTempo,500\n& sharpf sharpc 3_4 gg E_4 ! gg LA_2 Cr_8 LAl_8 !t\n");
        File.WriteAllText(Path.Combine(folder, "fast.bww"), "\"T\",(T,L,0,0,Times New Roman,16,700,0,0,18,0,0,0)\nTuneTempo,120\n& sharpf sharpc 3_4 gg E_4 ! gg LA_2 Cr_8 LAl_8 !t\n");
        var output = Path.Combine(Path.GetDirectoryName(tunes)!, "site");

        var report = await new Builder(new BuildOptions { TuneFolders = [tunes], Out = output },
            new OnePageEngraver(), new EmptyPdf()).BuildAsync();

        Assert.Empty(report.Problems);
        var tuneJson = File.ReadAllText(Path.Combine(output, "data", "tunes", "t", "tune.json"));
        Assert.Contains("\"tempo\":80,", tuneJson);
        Assert.Contains("\"tempo\":120,", tuneJson);
    }
}
