using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace PublicSite.SiteBuilder;

/// <summary>
/// The preview server (<c>site-builder serve</c>): the built site as static files on 127.0.0.1. It sends the types the Open
/// page needs (<c>.mjs</c> as JavaScript, <c>.wasm</c> as WebAssembly: browsers refuse module scripts and streaming
/// compilation without them), and <c>application/octet-stream</c> for anything it does not know, such as Verovio's and
/// .NET's <c>.dat</c> files. Pages are never cached, so an edit shows on reload.
/// </summary>
internal sealed class StaticServer : IAsyncDisposable
{
    private readonly WebApplication _app;

    private StaticServer(WebApplication app, Uri address)
    {
        _app = app;
        Address = address;
    }

    /// <summary>Where it listens, for example <c>http://127.0.0.1:5080/</c>.</summary>
    public Uri Address { get; }

    /// <param name="port">The port; 0 takes any free one (the tests).</param>
    public static async Task<StaticServer> StartAsync(string folder, int port)
    {
        var root = Path.GetFullPath(folder);
        if (!Directory.Exists(root)) throw new DirectoryNotFoundException($"The folder '{folder}' does not exist. Build the site first.");

        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.SetMinimumLevel(LogLevel.Warning);
        builder.WebHost.UseUrls($"http://127.0.0.1:{port}");
        var app = builder.Build();

        var types = new FileExtensionContentTypeProvider();
        types.Mappings[".js"] = "text/javascript";
        types.Mappings[".mjs"] = "text/javascript";
        types.Mappings[".wasm"] = "application/wasm";
        types.Mappings[".json"] = "application/json";
        types.Mappings[".svg"] = "image/svg+xml";
        types.Mappings[".bww"] = "text/plain; charset=utf-8";
        var files = new PhysicalFileProvider(root);
        app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = files });
        app.UseStaticFiles(new StaticFileOptions
        {
            FileProvider = files,
            ContentTypeProvider = types,
            ServeUnknownFileTypes = true,
            DefaultContentType = "application/octet-stream",
            OnPrepareResponse = context => context.Context.Response.Headers.CacheControl = "no-cache",
        });

        await app.StartAsync();
        var bound = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First();
        return new StaticServer(app, new Uri(bound.Replace("[::]", "127.0.0.1")));
    }

    /// <summary>Waits until the server is stopped (Ctrl+C).</summary>
    public Task WaitAsync(CancellationToken ct) => _app.WaitForShutdownAsync(ct);

    public async ValueTask DisposeAsync()
    {
        await _app.StopAsync();
        await _app.DisposeAsync();
    }
}
