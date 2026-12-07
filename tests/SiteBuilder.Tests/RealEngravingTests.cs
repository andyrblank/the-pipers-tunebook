using System.Text.Json;
using BwwRender;
using BwwRender.Pdf;
using PublicSite.SiteBuilder;

namespace SiteBuilder.Tests;

internal static class RealEngraving
{
    public const string MissingReason = "No native Verovio build found. Run native/build-verovio.sh in bww-render or set BWW_VEROVIO_NATIVE.";

    public static readonly VerovioLocation? Location = Find();

    public static bool Available => Location is not null && File.Exists(VerovioLocator.WorkerPath);

    private static VerovioLocation? Find()
    {
        try { return VerovioLocator.Resolve(null, null, Environment.GetEnvironmentVariable, Directory.GetCurrentDirectory(), BuildInfo.BwwRenderRoot); }
        catch (VerovioNotFoundException) { return null; }
    }
}

internal sealed class NativeFactAttribute : FactAttribute
{
    public NativeFactAttribute()
    {
        if (!RealEngraving.Available) Skip = RealEngraving.MissingReason;
    }
}

public class RealEngravingTests
{
    private static string Repo([System.Runtime.CompilerServices.CallerFilePath] string here = "") =>
        Path.GetFullPath(Path.Combine(Path.GetDirectoryName(here)!, "..", ".."));

    [NativeFact]
    public async Task The_samples_and_tunes_are_engraved_by_the_worker_process_including_multi_part_scores()
    {
        var output = Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"), "site");
        var options = new BuildOptions
        {
            TuneFolders = [Path.Combine(Repo(), "tunes"), Path.Combine(Repo(), "samples")],
            Out = output,
            VerovioData = RealEngraving.Location!.Data,
            VerovioLibrary = RealEngraving.Location.Library ?? "",
        };

        var report = await new Builder(options, Builder.CreateEngraver(options), new SkiaPdfMaker()).BuildAsync();

        Assert.Empty(report.Problems);

        var desktop = File.ReadAllText(Path.Combine(output, "data", "tunes", "amazing-grace", "1-desktop.svg"));
        var phone = File.ReadAllText(Path.Combine(output, "data", "tunes", "amazing-grace", "1-phone.svg"));
        Assert.Contains("class=\"kt-music kt-music--desktop\"", desktop);
        Assert.Contains("class=\"kt-music kt-music--phone\"", phone);
        Assert.Contains(">E</tspan>", desktop);
        Assert.True(new FileInfo(Path.Combine(output, "data", "tunes", "amazing-grace", "1-letters.pdf")).Length > 1000);

        // Two-part demo tune: Boys from the County Cork
        var corkDir = Path.Combine(output, "data", "tunes", "boys-from-the-county-cork");
        var bwwmPath = Path.Combine(corkDir, "boys-from-the-county-cork.bwwm");
        Assert.True(File.Exists(bwwmPath));
        var doc = BwwmReader.Read(File.ReadAllText(bwwmPath));
        Assert.Equal(2, doc.Parts.Count);

        using var tuneDoc = JsonDocument.Parse(File.ReadAllText(Path.Combine(corkDir, "tune.json")));
        var parts = tuneDoc.RootElement.GetProperty("parts");
        Assert.Equal(2, parts.GetArrayLength());
        Assert.True(parts[1].GetProperty("playsTogether").GetBoolean());
        Assert.True(parts[1].GetProperty("stacks").GetBoolean());

        Assert.True(File.Exists(Path.Combine(corkDir, "score-1-2-desktop.svg")));
        Assert.True(File.Exists(Path.Combine(corkDir, "score-1-2-phone.svg")));
        Assert.True(new FileInfo(Path.Combine(corkDir, "score-1-2-letters.pdf")).Length > 1000);
        Assert.True(new FileInfo(Path.Combine(corkDir, "score-1-2-no-letters.pdf")).Length > 1000);
        Assert.Contains(">birl</tspan>", File.ReadAllText(Path.Combine(corkDir, "1-desktop.svg")));
        Assert.Contains(">birl</tspan>", File.ReadAllText(Path.Combine(corkDir, "score-1-2-desktop.svg")));
    }

    [Fact]
    public void Verovio_that_is_not_where_the_options_say_is_an_error_that_names_the_place()
    {
        var empty = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"))).FullName;

        var ex = Assert.Throws<VerovioNotFoundException>(() => Builder.CreateEngraver(new BuildOptions { VerovioData = Path.Combine(empty, "nope") }));

        Assert.Contains("nope", ex.Message);
    }
}
