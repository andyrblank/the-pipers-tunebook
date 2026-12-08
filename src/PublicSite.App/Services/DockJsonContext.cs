using System.Text.Json;
using System.Text.Json.Serialization;
using BwwRender;

namespace PublicSite.App.Services;

public sealed class DockPlayerConfigDto
{
    public string Slug { get; set; } = "";
    public int PartId { get; set; }
    public int PartOrder { get; set; }
    public List<DockSourceDto> Sources { get; set; } = [];
    public List<DockAlongPartDto> PlayAlong { get; set; } = [];
    public List<int> AlongIds { get; set; } = [];
    public List<DockSoundPackDto> SoundPacks { get; set; } = [];
}

public sealed class DockSoundPackDto
{
    public string Id { get; set; } = "";
    public string Label { get; set; } = "";
    public string Kind { get; set; } = "";
    public string CreditHtml { get; set; } = "";
    public Dictionary<string, string> Files { get; set; } = [];
}

public sealed class DockSourceDto
{
    public int Id { get; set; }
    public string Title { get; set; } = "";
    public int Tempo { get; set; }
    public string Meter { get; set; } = "4/4";
    public int PartOrder { get; set; }
    public bool Score { get; set; }
    public string? TimelineUrl { get; set; }
    public DockTimelineDto? TimelineData { get; set; }
}

public sealed class DockAlongPartDto
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public int Order { get; set; }
    public List<DockSourceDto> Sources { get; set; } = [];
}

public sealed class DockTimelineDto
{
    public List<DockTimelineEventDto> Events { get; set; } = [];
    public double TotalBeats { get; set; }
    public List<int> Bars { get; set; } = [];

    public static DockTimelineDto? From(TimelineResult? result)
    {
        if (result is null) return null;
        return new DockTimelineDto
        {
            TotalBeats = result.TotalBeats,
            Bars = [.. result.Bars],
            Events = result.Events.Select(e => new DockTimelineEventDto
            {
                Id = e.Id,
                P = e.P,
                B = e.B,
                D = e.D,
                G = [.. e.G],
                Tie = e.Tie,
                M = e.M,
            }).ToList(),
        };
    }
}

public sealed class DockTimelineEventDto
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("p")] public string P { get; set; } = "";
    [JsonPropertyName("b")] public double B { get; set; }
    [JsonPropertyName("d")] public double D { get; set; }
    [JsonPropertyName("g")] public List<string> G { get; set; } = [];
    [JsonPropertyName("tie")] public bool Tie { get; set; }
    [JsonPropertyName("m")] public int M { get; set; }
}

[JsonSourceGenerationOptions(
    PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase,
    DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull)]
[JsonSerializable(typeof(DockPlayerConfigDto))]
[JsonSerializable(typeof(CatalogManifest))]
[JsonSerializable(typeof(TuneDetail))]
public sealed partial class AppJsonContext : JsonSerializerContext;
