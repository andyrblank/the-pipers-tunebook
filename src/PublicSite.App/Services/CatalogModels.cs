using System.Text.Json;

namespace PublicSite.App.Services;

public sealed record CatalogManifest(
    string SiteName,
    string EngraverVersion,
    bool VerovioReady,
    string Contact,
    string Disclaimer,
    IReadOnlyDictionary<string, JsonElement> Layouts,
    IReadOnlyList<CatalogTuneSummary> Tunes);

public sealed record CatalogTuneSummary(
    string Slug,
    string Title,
    string Type,
    string Composer,
    int Tempo,
    int PartCount,
    IReadOnlyList<string> PartNames,
    bool MultiPart,
    bool Sample);

public sealed record TuneDetail(
    string Slug,
    string Title,
    string Type,
    string Composer,
    bool Sample,
    string? BwwmUrl,
    IReadOnlyList<TunePartDetail> Parts,
    IReadOnlyList<TuneScoreArtifact> Scores);

public sealed record TunePartDetail(
    int Id,
    string Name,
    int Order,
    bool PlaysTogether,
    bool Stacks,
    string? CompatibilityReason,
    IReadOnlyList<TuneSourceDetail> Sources);

public sealed record TuneSourceDetail(
    int Id,
    string Title,
    int Tempo,
    string Meter,
    string DesktopSvgUrl,
    string PhoneSvgUrl,
    string TimelineUrl,
    string LettersPdfUrl,
    string NoLettersPdfUrl,
    string BwwUrl,
    string BwwFileName);

public sealed record TuneScoreArtifact(
    string Key,
    IReadOnlyList<int> PartIds,
    string DesktopSvgUrl,
    string PhoneSvgUrl,
    string LettersPdfUrl,
    string NoLettersPdfUrl);
