using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace PublicSite.SiteBuilder;

/// <summary>
/// The preview server (<c>site-builder serve</c>): serves the built Blazor WebAssembly SPA on 127.0.0.1 with proper
/// MIME types (<c>.mjs</c>, <c>.wasm</c>, <c>.bww</c>, <c>.bwwm</c>) and SPA route fallback to <c>index.html</c>.
/// </summary>
internal sealed class StaticServer : IAsyncDisposable
{
    private static readonly string[] AssetPrefixes = ["/data/", "/verovio/", "/_framework/", "/css/", "/js/", "/fonts/", "/audio/"];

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
        types.Mappings[".flac"] = "audio/flac";
        types.Mappings[".bww"] = "text/plain; charset=utf-8";
        types.Mappings[".bwwm"] = "application/xml; charset=utf-8";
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

        app.Run(async context =>
        {
            if (HttpMethods.IsGet(context.Request.Method) || HttpMethods.IsHead(context.Request.Method))
            {
                var path = context.Request.Path.Value ?? "/";
                var isAssetPath = AssetPrefixes.Any(prefix => path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                    || Path.HasExtension(path);
                var indexPath = Path.Combine(root, "index.html");
                if (!isAssetPath && File.Exists(indexPath))
                {
                    context.Response.Headers.CacheControl = "no-cache";
                    context.Response.ContentType = "text/html; charset=utf-8";
                    await context.Response.SendFileAsync(indexPath);
                    return;
                }
            }

            context.Response.StatusCode = StatusCodes.Status404NotFound;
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
