using PublicSite.SiteBuilder;

namespace SiteBuilder.Tests;

public class CommandLineTests
{
    private static BuildOptions BuildOf(params string[] args) => Assert.IsType<BuildCommand>(CommandLine.Parse(args)).Options;

    [Fact]
    public void A_build_takes_the_tune_folders_the_app_and_the_verovio_options()
    {
        var o = BuildOf("build", "--tunes", "tunes", "--tunes", "samples", "--out", "site", "--app", "app-www",
            "--base-href", "/tunebook/", "--contact", "hello@example.com", "--verovio-js", "js",
            "--verovio-data", "d", "--verovio-library", "l");

        Assert.Equal(["tunes", "samples"], o.TuneFolders);
        Assert.Equal("site", o.Out);
        Assert.Equal("app-www", o.App);
        Assert.Equal("/tunebook/", o.BaseHref);
        Assert.Equal("hello@example.com", o.Contact);
        Assert.Equal("js", o.VerovioJs);
        Assert.Equal("d", o.VerovioData);
        Assert.Equal("l", o.VerovioLibrary);
    }

    [Fact]
    public void Without_tune_folders_the_build_uses_tunes() => Assert.Equal(["tunes"], BuildOf().TuneFolders);

    [Theory]
    [InlineData("--engine", "native")]
    [InlineData("--python", "python")]
    [InlineData("--verovio-worker", "worker.dll")]
    [InlineData("--verovio-licences", "licences")]
    [InlineData("--web", "web")]
    [InlineData("--browser", "browser")]
    public void The_options_of_the_old_engines_are_gone(string option, string value)
    {
        var error = Assert.IsType<CommandError>(CommandLine.Parse([option, value]));
        Assert.Contains(option, error.Message);
    }

    [Fact]
    public void An_option_without_its_value_is_an_error() =>
        Assert.Contains("--out needs a value", Assert.IsType<CommandError>(CommandLine.Parse(["--out"])).Message);

    [Fact]
    public void Serve_defaults_to_the_site_folder_on_port_5080()
    {
        var serve = Assert.IsType<ServeCommand>(CommandLine.Parse(["serve"]));
        Assert.Equal("site", serve.Folder);
        Assert.Equal(5080, serve.Port);
    }

    [Fact]
    public void Serve_takes_a_folder_and_a_port()
    {
        var serve = Assert.IsType<ServeCommand>(CommandLine.Parse(["serve", "out", "6123"]));
        Assert.Equal("out", serve.Folder);
        Assert.Equal(6123, serve.Port);
    }

    [Fact]
    public void Serve_refuses_port_5060_because_browsers_block_it()
    {
        var error = Assert.IsType<CommandError>(CommandLine.Parse(["serve", "site", "5060"]));
        Assert.Contains("5060", error.Message);
        Assert.Contains("block", error.Message);
    }

    [Theory]
    [InlineData("abc")]
    [InlineData("0")]
    [InlineData("70000")]
    public void Serve_refuses_a_port_that_is_not_a_port(string port) =>
        Assert.IsType<CommandError>(CommandLine.Parse(["serve", "site", port]));
}
