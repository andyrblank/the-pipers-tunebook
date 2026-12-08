using PublicSite.SiteBuilder;

namespace SiteBuilder.Tests;

public class StaticServerTests
{
    private static string Folder()
    {
        var folder = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"), "site")).FullName;
        Directory.CreateDirectory(Path.Combine(folder, "_framework"));
        File.WriteAllBytes(Path.Combine(folder, "_framework", "dotnet.native.wasm"), [0, 0x61, 0x73, 0x6d]);
        File.WriteAllText(Path.Combine(folder, "verovio.mjs"), "export default 1;");
        File.WriteAllText(Path.Combine(folder, "app.js"), "1");
        File.WriteAllText(Path.Combine(folder, "tune.json"), "{}");
        File.WriteAllText(Path.Combine(folder, "tune.bww"), "x");
        File.WriteAllText(Path.Combine(folder, "tune.bwwm"), "<bwwm version=\"1\"/>");
        File.WriteAllBytes(Path.Combine(folder, "Low-A.flac"), [0x66, 0x4c, 0x61, 0x43]);
        File.WriteAllBytes(Path.Combine(folder, "icudt.dat"), [1, 2, 3]);
        File.WriteAllBytes(Path.Combine(folder, "something.unknownext"), [1]);
        File.WriteAllText(Path.Combine(folder, "index.html"), "<p>home</p>");
        Directory.CreateDirectory(Path.Combine(folder, "data", "tunes", "a"));
        File.WriteAllText(Path.Combine(folder, "data", "tunes", "a", "tune.json"), "{}");
        return folder;
    }

    private static async Task<(HttpResponseMessage Response, string Type, string Body)> Get(string path)
    {
        await using var server = await StaticServer.StartAsync(Folder(), 0);
        using var http = new HttpClient { BaseAddress = server.Address };
        var response = await http.GetAsync(path);
        return (response, response.Content.Headers.ContentType?.MediaType ?? "", await response.Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData("/_framework/dotnet.native.wasm", "application/wasm")]
    [InlineData("/verovio.mjs", "text/javascript")]
    [InlineData("/app.js", "text/javascript")]
    [InlineData("/tune.json", "application/json")]
    [InlineData("/tune.bww", "text/plain")]
    [InlineData("/tune.bwwm", "application/xml")]
    [InlineData("/Low-A.flac", "audio/flac")]
    [InlineData("/icudt.dat", "application/octet-stream")]
    [InlineData("/something.unknownext", "application/octet-stream")]
    [InlineData("/index.html", "text/html")]
    public async Task Files_are_served_with_the_types_the_app_needs(string path, string type)
    {
        var (response, actual, _) = await Get(path);

        Assert.Equal(System.Net.HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(type, actual);
    }

    [Theory]
    [InlineData("/", "<p>home</p>")]
    [InlineData("/tune/amazing-grace", "<p>home</p>")]
    [InlineData("/open", "<p>home</p>")]
    [InlineData("/letters", "<p>home</p>")]
    public async Task Spa_routes_fall_back_to_index_html(string path, string html)
    {
        var (response, _, body) = await Get(path);

        Assert.Equal(System.Net.HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(html, body);
    }

    [Theory]
    [InlineData("/nope.html")]
    [InlineData("/data/missing.json")]
    [InlineData("/_framework/missing.wasm")]
    public async Task Missing_asset_files_still_return_404(string path)
    {
        var (response, _, _) = await Get(path);

        Assert.Equal(System.Net.HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task It_listens_on_the_loopback_address_only()
    {
        await using var server = await StaticServer.StartAsync(Folder(), 0);

        Assert.Equal("127.0.0.1", server.Address.Host);
        Assert.NotEqual(0, server.Address.Port);
    }

    [Fact]
    public async Task A_folder_that_does_not_exist_is_an_error()
    {
        var ex = await Assert.ThrowsAsync<DirectoryNotFoundException>(() => StaticServer.StartAsync("no-such-site-folder", 0));

        Assert.Contains("no-such-site-folder", ex.Message);
    }
}
