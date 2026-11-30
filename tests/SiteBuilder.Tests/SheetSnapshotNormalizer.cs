using System.Text;
using System.Text.RegularExpressions;

namespace SiteBuilder.Tests;

/// <summary>
/// Blanks what changes between two engravings of the same tune, so the golden snapshot compare (<see cref="SheetSnapshotCompare"/>)
/// sees only real differences. In an SVG that is Verovio's random ids: every <c>id="…"</c> value and every <c>id-…</c> token inside
/// <c>class="…"</c> (spanning ties and endings) is renamed <c>n1</c>, <c>n2</c> … in order of first appearance, and the name is
/// replaced wherever it appears after a non-word character (so also after a hyphen, as in <c>E050-lk87cxa</c>, a glyph id that ends
/// with the root id). In a PDF it is <c>/CreationDate</c>, <c>/ModDate</c> and <c>/ID</c>. Everything else stays as it was.
/// </summary>
internal static partial class SheetSnapshotNormalizer
{
    [GeneratedRegex(@"(?<=\s)id=""(?<id>[^""]*)""|(?<=\s)class=""(?<class>[^""]*)""", RegexOptions.CultureInvariant)]
    private static partial Regex IdSources();

    [GeneratedRegex(@"(?<=^|\s)id-(?<id>\S+)", RegexOptions.CultureInvariant)]
    private static partial Regex ClassIdToken();

    [GeneratedRegex(@"^m\d+p?-", RegexOptions.CultureInvariant)]
    private static partial Regex PreparedPrefix();

    public static string NormalizeSvg(string svg)
    {
        var ids = new List<string>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        void Add(string id)
        {
            if (id.Length > 0 && seen.Add(id)) ids.Add(id);
            // Changed from bww-render's copy: a prepared page has ids like m1-d1s7ln7u, while Verovio also writes the bare
            // d1s7ln7u as a class token (systemMilestoneEnd, pageMilestoneEnd), so the bare id is renamed too.
            var bare = PreparedPrefix().Replace(id, "");
            if (bare.Length > 0 && bare != id && seen.Add(bare)) ids.Add(bare);
        }

        foreach (Match match in IdSources().Matches(svg))
        {
            if (match.Groups["id"].Success) Add(match.Groups["id"].Value);
            else
                foreach (Match token in ClassIdToken().Matches(match.Groups["class"].Value)) Add(token.Groups["id"].Value);
        }

        if (ids.Count == 0) return svg;

        var names = new Dictionary<string, string>(StringComparer.Ordinal);
        for (var i = 0; i < ids.Count; i++) names[ids[i]] = "n" + (i + 1);

        // Longest first, so an id such as E050-lk87cxa wins over the root id lk87cxa at the same place.
        var alternatives = string.Join('|', ids.OrderByDescending(id => id.Length).ThenBy(id => id, StringComparer.Ordinal).Select(Regex.Escape));
        var references = new Regex($@"(?<!\w)(?:{alternatives})(?!\w)", RegexOptions.CultureInvariant);
        return references.Replace(svg, m => names[m.Value]);
    }

    [GeneratedRegex(@"/(?<key>CreationDate|ModDate)\s*\([^)]*\)", RegexOptions.CultureInvariant)]
    private static partial Regex PdfDate();

    [GeneratedRegex(@"/ID\s*\[[^\]]*\]", RegexOptions.CultureInvariant)]
    private static partial Regex PdfId();

    public static byte[] NormalizePdf(byte[] pdf)
    {
        // Latin-1 maps every byte to one char and back, so the binary parts survive the round trip untouched.
        var text = Encoding.Latin1.GetString(pdf);
        var result = PdfId().Replace(PdfDate().Replace(text, m => $"/{m.Groups["key"].Value} ()"), "/ID [<> <>]");
        return ReferenceEquals(result, text) || result == text ? pdf : Encoding.Latin1.GetBytes(result);
    }
}
