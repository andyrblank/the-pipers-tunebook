using System.Reflection;
using System.Runtime.InteropServices;

namespace PublicSite.SiteBuilder;

/// <summary>Where native Verovio is: its <c>data</c> folder and, when known, the library file.</summary>
internal sealed record VerovioLocation(string Data, string? Library);

/// <summary>Native Verovio could not be found. The message says how to fix that.</summary>
internal sealed class VerovioNotFoundException(string message) : Exception(message);

/// <summary>What the build knows about itself.</summary>
internal static class BuildInfo
{
    /// <summary>The bww-render folder this builder was built against (<c>BwwRenderRoot</c>), whose <c>native/out</c> holds Verovio.</summary>
    public static string? BwwRenderRoot { get; } = typeof(BuildInfo).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
        .FirstOrDefault(a => a.Key == "BwwRenderRoot")?.Value is { Length: > 0 } root ? root : null;
}

/// <summary>
/// Finds what the build needs to engrave: the worker (<c>BwwRender.Verovio.Worker.dll</c>, copied next to the builder)
/// and native Verovio. Verovio comes from, in order: <c>--verovio-data</c> and <c>--verovio-library</c>; the variables
/// <c>BWW_VEROVIO_DATA</c> and <c>BWW_VEROVIO_LIBRARY</c>; a folder laid out like <c>native/out</c> named by
/// <c>BWW_VEROVIO_NATIVE</c>; and <c>native/out</c> in the bww-render the builder was built against.
/// <c>native/build-verovio.sh</c> (in bww-render) makes <c>native/out</c>.
/// </summary>
internal static class VerovioLocator
{
    public const string DataVariable = "BWW_VEROVIO_DATA";
    public const string LibraryVariable = "BWW_VEROVIO_LIBRARY";
    public const string NativeVariable = "BWW_VEROVIO_NATIVE";
    public const string WorkerFile = "BwwRender.Verovio.Worker.dll";

    /// <summary>The worker, next to the builder's own assembly.</summary>
    public static string WorkerPath => Path.Combine(AppContext.BaseDirectory, WorkerFile);

    /// <summary>The folder name <c>native/build-verovio.sh</c> gives this platform under <c>native/out</c>: <c>win-x64</c>, <c>linux-x64</c>, <c>osx-arm64</c>.</summary>
    public static string Rid =>
        (OperatingSystem.IsWindows() ? "win" : OperatingSystem.IsMacOS() ? "osx" : "linux") + "-" +
        (RuntimeInformation.ProcessArchitecture == Architecture.Arm64 ? "arm64" : "x64");

    public static string LibraryFile =>
        OperatingSystem.IsWindows() ? "verovio.dll" : OperatingSystem.IsMacOS() ? "libverovio.dylib" : "libverovio.so";

    public static string Instructions =>
        "Build it with native/build-verovio.sh (it makes native/out in the bww-render repository), or pass --verovio-data <folder> " +
        $"and --verovio-library <file>, or set {DataVariable} and {LibraryVariable} (or {NativeVariable} to a native/out folder).";

    /// <param name="bwwRenderRoot">The bww-render folder to look in for <c>native/out</c> last (the one the builder was built against).</param>
    public static VerovioLocation Resolve(string? dataOption, string? libraryOption, Func<string, string?> environment, string currentDirectory,
        string? bwwRenderRoot = null)
    {
        var data = Explicit(dataOption) ?? Explicit(environment(DataVariable));
        var library = Explicit(libraryOption) ?? Explicit(environment(LibraryVariable));
        if (data is not null && !Directory.Exists(Path.GetFullPath(data, currentDirectory)))
            throw new VerovioNotFoundException($"Verovio's data folder '{Path.GetFullPath(data, currentDirectory)}' does not exist. {Instructions}");
        if (library is not null && !File.Exists(Path.GetFullPath(library, currentDirectory)))
            throw new VerovioNotFoundException($"The Verovio library '{Path.GetFullPath(library, currentDirectory)}' does not exist. {Instructions}");

        var native = FromNative(NativeRoots(environment, currentDirectory, bwwRenderRoot));
        if (data is not null)
            return new VerovioLocation(Path.GetFullPath(data, currentDirectory), library is null ? native?.Library : Path.GetFullPath(library, currentDirectory));
        if (native is null) throw new VerovioNotFoundException($"Verovio was not found. {Instructions}");
        return library is null ? native : native with { Library = Path.GetFullPath(library, currentDirectory) };
    }

    private static string? Explicit(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static IEnumerable<string> NativeRoots(Func<string, string?> environment, string currentDirectory, string? bwwRenderRoot)
    {
        if (Explicit(environment(NativeVariable)) is { } folder) yield return Path.GetFullPath(folder, currentDirectory);
        if (Explicit(bwwRenderRoot) is { } root) yield return Path.Combine(Path.GetFullPath(root, currentDirectory), "native", "out");
    }

    /// <summary>The first folder laid out like <c>native/out</c> (<c>data/</c> and <c>&lt;rid&gt;/&lt;library&gt;</c>).</summary>
    private static VerovioLocation? FromNative(IEnumerable<string> roots)
    {
        foreach (var root in roots)
        {
            var library = Path.Combine(root, Rid, LibraryFile);
            var data = Path.Combine(root, "data");
            if (File.Exists(library) && Directory.Exists(data)) return new VerovioLocation(data, library);
        }

        return null;
    }
}
