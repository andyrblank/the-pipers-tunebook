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
    public async Task The_samples_are_engraved_by_the_worker_process_the_builder_carries()
    {
        var output = Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"), "site");
        var options = new BuildOptions { TuneFolders = [Path.Combine(Repo(), "samples")], Out = output, Web = Path.Combine(Repo(), "web"),
            VerovioData = RealEngraving.Location!.Data, VerovioLibrary = RealEngraving.Location.Library ?? "" };

        var report = await new Builder(options, Builder.CreateEngraver(options), new SkiaPdfMaker()).BuildAsync();

        Assert.Empty(report.Problems);
        var page = File.ReadAllText(Path.Combine(output, "tunes", "amazing-grace", "index.html"));
        Assert.Contains("class=\"kt-music kt-music--desktop\"", page);
        Assert.Contains("class=\"kt-music kt-music--phone\"", page);
        Assert.Contains(">E</tspan>", page); // a letter was drawn
        Assert.True(new FileInfo(Path.Combine(output, "tunes", "amazing-grace", "1-letters.pdf")).Length > 1000);
    }

    [Fact]
    public void Verovio_that_is_not_where_the_options_say_is_an_error_that_names_the_place()
    {
        var empty = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"))).FullName;

        var ex = Assert.Throws<VerovioNotFoundException>(() => Builder.CreateEngraver(new BuildOptions { VerovioData = Path.Combine(empty, "nope") }));

        Assert.Contains("nope", ex.Message);
    }
}
