using System.Text;

namespace SiteBuilder.Tests;

/// <summary>Compares two built sites file by file after normalising Verovio's random ids (in .svg, .html, .json and other text; CRLF counts as LF, since a checkout may have either) and PDF dates. Each difference is one line.</summary>
internal static class SiteSnapshotComparer
{
    private static readonly HashSet<string> TextTypes = [".html", ".svg", ".json", ".js", ".mjs", ".css", ".txt", ".bww", ".xml"];

    public static IReadOnlyList<string> Compare(string a, string b)
    {
        var left = Files(a);
        var right = Files(b);
        var differences = new List<string>();
        foreach (var relative in left.Keys.Union(right.Keys).Order(StringComparer.Ordinal))
        {
            if (!right.ContainsKey(relative)) differences.Add($"{relative}: only in A");
            else if (!left.ContainsKey(relative)) differences.Add($"{relative}: only in B");
            else if (!Normalised(left[relative]).AsSpan().SequenceEqual(Normalised(right[relative]))) differences.Add($"{relative}: differs");
        }

        return differences;
    }

    /// <summary>Files on both sides whose bytes differ before normalising (what the normaliser had to hide).</summary>
    public static IReadOnlyList<string> RawDifferences(string a, string b)
    {
        var left = Files(a);
        var right = Files(b);
        return left.Keys.Intersect(right.Keys).Order(StringComparer.Ordinal)
            .Where(f => !File.ReadAllBytes(left[f]).AsSpan().SequenceEqual(File.ReadAllBytes(right[f]))).ToList();
    }

    private static Dictionary<string, string> Files(string root) =>
        Directory.EnumerateFiles(root, "*", SearchOption.AllDirectories)
            .ToDictionary(f => Path.GetRelativePath(root, f).Replace(Path.DirectorySeparatorChar, '/'), f => f, StringComparer.Ordinal);

    private static byte[] Normalised(string file)
    {
        var bytes = File.ReadAllBytes(file);
        var extension = Path.GetExtension(file).ToLowerInvariant();
        if (extension == ".pdf") return SheetSnapshotNormalizer.NormalizePdf(bytes);
        return TextTypes.Contains(extension) ? Encoding.UTF8.GetBytes(SheetSnapshotNormalizer.NormalizeSvg(Encoding.UTF8.GetString(bytes).ReplaceLineEndings("\n"))) : bytes;
    }
}

/// <summary>
/// Opt-in: does nothing unless <c>SITE_SNAPSHOT_A</c> and <c>SITE_SNAPSHOT_B</c> name two built sites (for example the
/// samples built before and after a change). Then it fails, listing every file that differs or exists on one side only.
/// </summary>
public class SiteSnapshotCompare
{
    [Fact]
    public void Two_built_sites_are_the_same_when_SITE_SNAPSHOT_A_and_SITE_SNAPSHOT_B_are_set()
    {
        var a = Environment.GetEnvironmentVariable("SITE_SNAPSHOT_A");
        var b = Environment.GetEnvironmentVariable("SITE_SNAPSHOT_B");
        if (string.IsNullOrWhiteSpace(a) || string.IsNullOrWhiteSpace(b)) return; // opt-in

        Assert.True(Directory.Exists(a), $"SITE_SNAPSHOT_A is not a folder: {a}");
        Assert.True(Directory.Exists(b), $"SITE_SNAPSHOT_B is not a folder: {b}");
        var raw = SiteSnapshotComparer.RawDifferences(a, b);
        var differences = SiteSnapshotComparer.Compare(a, b);
        Assert.True(differences.Count == 0,
            $"{differences.Count} file(s) differ between the sites after normalising ({raw.Count} before):\n" + string.Join('\n', differences));
    }

    [Fact]
    public void The_normaliser_hides_only_ids_so_a_real_change_still_shows()
    {
        var root = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "site-tests", Guid.NewGuid().ToString("n"))).FullName;
        var a = Directory.CreateDirectory(Path.Combine(root, "a")).FullName;
        var b = Directory.CreateDirectory(Path.Combine(root, "b")).FullName;
        File.WriteAllText(Path.Combine(a, "p.html"), "<g id=\"m1-x1\"/><use href=\"#m1-x1\"/> same");
        File.WriteAllText(Path.Combine(b, "p.html"), "<g id=\"m1-y9\"/><use href=\"#m1-y9\"/> same");
        File.WriteAllText(Path.Combine(a, "q.json"), "{\"a\":1}");
        File.WriteAllText(Path.Combine(b, "q.json"), "{\"a\":2}");

        Assert.Contains("p.html", SiteSnapshotComparer.RawDifferences(a, b));
        Assert.Equal(["q.json: differs"], SiteSnapshotComparer.Compare(a, b));
    }
}
