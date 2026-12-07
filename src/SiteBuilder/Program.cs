// site-builder: builds the static Blazor WASM SPA and pre-engraved tune data from the tune folders, and serves it.
//
//   site-builder [build] --tunes tunes [--tunes samples] --out site [--app <PublicSite.App publish wwwroot>]
//                [--base-href /] [--contact <email-or-url>]
//                [--verovio-js <folder with verovio-module.mjs, verovio.mjs and licences>]
//                [--verovio-data <data>] [--verovio-library <library>]
//   site-builder serve [folder] [port]        (defaults: site, 5080; http://127.0.0.1:5080/)
//
// Sheets are engraved by native Verovio in bww-render's worker process (BwwRender.Verovio.Worker.dll, carried next to
// this program). Verovio is found from --verovio-data/--verovio-library, BWW_VEROVIO_DATA/BWW_VEROVio_LIBRARY, a
// native/out folder named by BWW_VEROVIO_NATIVE, or native/out in the bww-render this was built against.
//
// The build exits 1 when a tune has a problem (a parse error, a broken tune.json, an unrenderable score), so CI refuses the change.
using BwwRender.Pdf;
using PublicSite.SiteBuilder;

switch (CommandLine.Parse(args))
{
    case CommandError error:
        Console.Error.WriteLine(error.Message);
        return 2;

    case ServeCommand serve:
        try
        {
            await using var server = await StaticServer.StartAsync(serve.Folder, serve.Port);
            Console.WriteLine($"Serving {Path.GetFullPath(serve.Folder)} at {server.Address} (Ctrl+C to stop).");
            using var stop = new CancellationTokenSource();
            Console.CancelKeyPress += (_, e) => { e.Cancel = true; stop.Cancel(); };
            await server.WaitAsync(stop.Token);
            return 0;
        }
        catch (Exception ex) when (ex is DirectoryNotFoundException or IOException or InvalidOperationException)
        {
            Console.Error.WriteLine($"error: {ex.Message}");
            return 1;
        }

    case BuildCommand build:
        var o = build.Options;
        var started = DateTime.UtcNow;
        Builder builder;
        try
        {
            builder = new Builder(o, Builder.CreateEngraver(o), new SkiaPdfMaker());
        }
        catch (VerovioNotFoundException ex)
        {
            Console.Error.WriteLine($"error: {ex.Message}");
            return 1;
        }

        var report = await builder.BuildAsync();
        foreach (var warning in report.Warnings) Console.WriteLine($"warning: {warning}");
        foreach (var problem in report.Problems) Console.Error.WriteLine($"problem: {problem}");
        Console.WriteLine($"{report.Tunes} tunes, {report.Pages} pages in {o.Out} ({(DateTime.UtcNow - started).TotalSeconds:F1} s); " +
            $"{report.Problems.Count} problems, {report.Warnings.Count} warnings.");
        return report.Problems.Count > 0 ? 1 : 0;

    default:
        return 2;
}
