// site-builder: builds the static site from the tune folders, and serves it for a look.
//
//   site-builder --tunes tunes [--tunes samples] --out site [--web web]
//                [--browser <BwwRender.Browser publish wwwroot>] [--verovio-js <folder with verovio-module.mjs, verovio.mjs and the licences>]
//                [--verovio-data <data>] [--verovio-library <library>]
//   site-builder serve [folder] [port]        (defaults: site, 5080; http://127.0.0.1:5080/)
//
// Sheets are engraved by native Verovio in bww-render's worker process (BwwRender.Verovio.Worker.dll, carried next to
// this program). Verovio is found from --verovio-data/--verovio-library, BWW_VEROVIO_DATA/BWW_VEROVIO_LIBRARY, a
// native/out folder named by BWW_VEROVIO_NATIVE, or native/out in the bww-render this was built against
// (native/build-verovio.sh makes it). The Open page's WebAssembly engine is --browser (dotnet publish of
// BwwRender.Browser) and --verovio-js (native/fetch-verovio-js.sh makes it).
//
// The build exits 1 when a tune has a problem (a missing rights field, a parse error), so CI refuses the change.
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
