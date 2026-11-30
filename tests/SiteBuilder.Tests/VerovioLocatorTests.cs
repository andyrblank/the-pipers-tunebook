using PublicSite.SiteBuilder;

namespace SiteBuilder.Tests;

public class VerovioLocatorTests
{
    private static string NativeFolder()
    {
        var root = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"), "out")).FullName;
        Directory.CreateDirectory(Path.Combine(root, "data"));
        Directory.CreateDirectory(Path.Combine(root, VerovioLocator.Rid));
        File.WriteAllText(Path.Combine(root, VerovioLocator.Rid, VerovioLocator.LibraryFile), "");
        return root;
    }

    private static string Elsewhere() => Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"))).FullName;

    [Fact]
    public void The_options_win_over_everything()
    {
        var folder = Elsewhere();
        var data = Directory.CreateDirectory(Path.Combine(folder, "d")).FullName;
        var library = Path.Combine(folder, "verovio.dll");
        File.WriteAllText(library, "");

        var found = VerovioLocator.Resolve(data, library, name => name == VerovioLocator.NativeVariable ? NativeFolder() : null, folder);

        Assert.Equal(data, found.Data);
        Assert.Equal(library, found.Library);
    }

    [Fact]
    public void BWW_VEROVIO_NATIVE_names_a_native_out_folder()
    {
        var native = NativeFolder();

        var found = VerovioLocator.Resolve(null, null, name => name == VerovioLocator.NativeVariable ? native : null, Elsewhere());

        Assert.Equal(Path.Combine(native, "data"), found.Data);
        Assert.Equal(Path.Combine(native, VerovioLocator.Rid, VerovioLocator.LibraryFile), found.Library);
    }

    [Fact]
    public void The_data_and_library_variables_are_read_too()
    {
        var folder = Elsewhere();
        var data = Directory.CreateDirectory(Path.Combine(folder, "d")).FullName;
        var library = Path.Combine(folder, "libverovio");
        File.WriteAllText(library, "");
        var env = new Dictionary<string, string?> { [VerovioLocator.DataVariable] = data, [VerovioLocator.LibraryVariable] = library };

        var found = VerovioLocator.Resolve(null, null, env.GetValueOrDefault, folder);

        Assert.Equal((data, library), (found.Data, found.Library));
    }

    [Fact]
    public void The_bww_render_the_builder_was_built_against_supplies_native_out_when_nothing_else_is_given()
    {
        var bwwRender = Elsewhere();
        var native = Directory.CreateDirectory(Path.Combine(bwwRender, "native")).FullName;
        Directory.Move(NativeFolder(), Path.Combine(native, "out"));

        var found = VerovioLocator.Resolve(null, null, _ => null, Elsewhere(), bwwRender + Path.DirectorySeparatorChar);

        Assert.Equal(Path.Combine(native, "out", "data"), found.Data);
    }

    [Fact]
    public void Missing_verovio_is_an_error_that_names_the_build_script_and_the_options()
    {
        var ex = Assert.Throws<VerovioNotFoundException>(() => VerovioLocator.Resolve(null, null, _ => null, Elsewhere(), Elsewhere()));

        Assert.Contains("build-verovio.sh", ex.Message);
        Assert.Contains("--verovio-data", ex.Message);
        Assert.Contains("--verovio-library", ex.Message);
        Assert.Contains("BWW_VEROVIO_NATIVE", ex.Message);
    }

    [Fact]
    public void A_data_option_that_is_not_a_folder_is_an_error_naming_it()
    {
        var ex = Assert.Throws<VerovioNotFoundException>(() =>
            VerovioLocator.Resolve("no-such-folder", null, _ => null, Elsewhere(), Elsewhere()));

        Assert.Contains("no-such-folder", ex.Message);
    }
}
