using System.Text;
using System.Text.Json;
using BwwRender;
using Microsoft.JSInterop;
using PublicSite.App.Services;

namespace PublicSite.App.Tests;

public class SessionAndCatalogTests
{
    private static string Repo([System.Runtime.CompilerServices.CallerFilePath] string here = "") =>
        Path.GetFullPath(Path.Combine(Path.GetDirectoryName(here)!, "..", ".."));

    private sealed class FakeVerovioModule : IJSObjectReference
    {
        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) =>
            InvokeAsync<TValue>(identifier, CancellationToken.None, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
        {
            object result = identifier switch
            {
                "engraveMei" => new[] { "<svg viewBox=\"0 0 100 50\"><g id=\"n1\" class=\"note\"/></svg>" },
                "isAvailable" => true,
                _ => throw new NotSupportedException($"Unexpected JS call '{identifier}'."),
            };
            return ValueTask.FromResult((TValue)result);
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private sealed class FakeJsRuntime : IJSRuntime
    {
        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) =>
            InvokeAsync<TValue>(identifier, CancellationToken.None, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
        {
            if (identifier == "import")
                return ValueTask.FromResult((TValue)(object)new FakeVerovioModule());
            throw new NotSupportedException($"Unexpected root JS call '{identifier}'.");
        }
    }

    [Fact]
    public async Task Path1_combines_two_bww_files_checks_compatibility_and_round_trips_bwwm()
    {
        var corkDir = Path.Combine(Repo(), "tunes", "boys-from-the-county-cork");
        var p1Bytes = await File.ReadAllBytesAsync(Path.Combine(corkDir, "boys-from-the-county-cork-piper-1.bww"));
        var p2Bytes = await File.ReadAllBytesAsync(Path.Combine(corkDir, "boys-from-the-county-cork-piper-2.bww"));

        var store = new SessionStore();
        var errors = store.AddFilesToComposer([
            ("boys-from-the-county-cork-piper-1.bww", p1Bytes),
            ("boys-from-the-county-cork-piper-2.bww", p2Bytes),
        ]);

        Assert.Empty(errors);
        Assert.Equal(2, store.ComposerParts.Count);
        Assert.All(store.ComposerParts, p =>
        {
            Assert.True(p.PlaysTogether, p.CompatibilityReason);
            Assert.True(p.Stacks, p.CompatibilityReason);
        });

        store.UpdateComposerPart(0, "Piper 1", "Lead melody");
        store.UpdateComposerPart(1, "Piper 2", "Seconds");
        store.MoveComposerPart(0, 1);
        Assert.Equal(["Piper 2", "Piper 1"], store.ComposerParts.Select(p => p.Name).ToArray());
        store.MoveComposerPart(1, -1);
        Assert.Equal(["Piper 1", "Piper 2"], store.ComposerParts.Select(p => p.Name).ToArray());

        var bwwmXml = store.BuildComposerBwwmXml();
        var roundTripped = BwwmReader.Read(bwwmXml);
        Assert.Equal(2, roundTripped.Parts.Count);
        Assert.Equal("Piper 1", roundTripped.Parts[0].Name);
        Assert.Equal("Piper 2", roundTripped.Parts[1].Name);

        await using var engraver = new LocalEngraverService(new FakeJsRuntime());
        var (ok, error, arrangement) = await store.CommitComposerToSessionAsync(engraver);
        Assert.True(ok, error);
        Assert.NotNull(arrangement);
        Assert.Equal(2, arrangement.Parts.Count);
        Assert.All(arrangement.Parts, p => Assert.True(p.PlaysTogether && p.Stacks));

        var score = await engraver.EngraveScoreAsync(arrangement.Parts, arrangement.Title);
        Assert.True(score.Ok, score.Error);
        Assert.Contains("id=\"k-n1\"", score.DesktopSvg);
        Assert.Contains("id=\"kp-n1\"", score.PhoneSvg);
    }

    [Fact]
    public async Task Path2_opens_a_bwwm_directly_and_loads_back_into_composer()
    {
        var corkDir = Path.Combine(Repo(), "tunes", "boys-from-the-county-cork");
        var p1Text = await File.ReadAllTextAsync(Path.Combine(corkDir, "boys-from-the-county-cork-piper-1.bww"));
        var p2Text = await File.ReadAllTextAsync(Path.Combine(corkDir, "boys-from-the-county-cork-piper-2.bww"));
        var xml = BwwmWriter.Write([
            new BwwmPartInput("piper-1", "Piper 1", null, 1, p1Text),
            new BwwmPartInput("piper-2", "Piper 2", null, 2, p2Text),
        ]);

        var store = new SessionStore();
        await using var engraver = new LocalEngraverService(new FakeJsRuntime());
        var (ok, error, arrangement) = await store.OpenBwwmAsync("cork.bwwm", Encoding.UTF8.GetBytes(xml), engraver);

        Assert.True(ok, error);
        Assert.NotNull(arrangement);
        Assert.Equal(2, arrangement.Parts.Count);
        Assert.Equal("Piper 1", arrangement.Parts[0].Name);
        Assert.Equal("Piper 2", arrangement.Parts[1].Name);
        Assert.True(arrangement.Parts[1].PlaysTogether);
        Assert.True(arrangement.Parts[1].Stacks);

        store.LoadArrangementIntoComposer(arrangement);
        Assert.Equal(2, store.ComposerParts.Count);
        Assert.Equal("Piper 2", store.ComposerParts[1].Name);
    }

    [Fact]
    public void CatalogStore_filter_handles_search_words_and_tune_type()
    {
        CatalogTuneSummary[] tunes =
        [
            new("boys-from-the-county-cork", "Boys from the County Cork", "4/4 March", "Traditional", 76, 2, ["Piper 1", "Piper 2"], true, false),
            new("amazing-grace", "Amazing Grace", "Slow Air", "Traditional", 60, 1, ["Melody"], false, true),
            new("barren-rocks-of-aden", "The Barren Rocks of Aden", "2/4 March", "A. Mackellar", 80, 1, ["Melody"], false, true),
        ];

        Assert.Equal(3, CatalogStore.Filter(tunes, "", "All").Count);
        Assert.Single(CatalogStore.Filter(tunes, "county march", "All"));
        Assert.Equal("boys-from-the-county-cork", CatalogStore.Filter(tunes, "county march", "All")[0].Slug);
        Assert.Single(CatalogStore.Filter(tunes, null, "Slow Air"));
        Assert.Empty(CatalogStore.Filter(tunes, "grace", "2/4 March"));
    }

    [Fact]
    public void DockPlayerConfigDto_round_trips_sound_packs_with_source_gen_context()
    {
        var dto = new DockPlayerConfigDto
        {
            Slug = "amazing-grace",
            PartId = 1,
            PartOrder = 0,
            SoundPacks =
            [
                new DockSoundPackDto
                {
                    Id = "cc0-chanter",
                    Label = "Recorded chanter (CC0)",
                    Kind = "samples",
                    CreditHtml = "IowaSpaceWizard",
                    Files = new Dictionary<string, string> { ["audio/packs/cc0-chanter/Low-A.flac"] = "audio/packs/cc0-chanter/Low-A.flac" },
                },
                new DockSoundPackDto
                {
                    Id = "kcb-ghb",
                    Label = "Highland bagpipe (KCB)",
                    Kind = "samples",
                    CreditHtml = "Kent Brodie",
                    Files = new Dictionary<string, string>
                    {
                        ["audio/packs/kcb-ghb/Chanter.flac"] = "audio/packs/kcb-ghb/Chanter.flac",
                        ["audio/packs/kcb-ghb/Drones.flac"] = "audio/packs/kcb-ghb/Drones.flac",
                    },
                },
                new DockSoundPackDto
                {
                    Id = "kcb-smallpipes",
                    Label = "Smallpipes (Walsh)",
                    Kind = "samples",
                    CreditHtml = "Kent Brodie",
                    Files = new Dictionary<string, string>
                    {
                        ["audio/packs/kcb-smallpipes/Chanter.flac"] = "audio/packs/kcb-smallpipes/Chanter.flac",
                        ["audio/packs/kcb-smallpipes/Drones.flac"] = "audio/packs/kcb-smallpipes/Drones.flac",
                    },
                },
                new DockSoundPackDto
                {
                    Id = "synth",
                    Label = "Synthesized (original)",
                    Kind = "synth",
                    CreditHtml = "Web Audio",
                    Files = [],
                },
            ],
        };

        var json = JsonSerializer.Serialize(dto, AppJsonContext.Default.DockPlayerConfigDto);
        var back = JsonSerializer.Deserialize(json, AppJsonContext.Default.DockPlayerConfigDto)!;
        Assert.Equal(["cc0-chanter", "kcb-ghb", "kcb-smallpipes", "synth"], back.SoundPacks.Select(p => p.Id).ToArray());
        Assert.Equal("audio/packs/cc0-chanter/Low-A.flac", back.SoundPacks[0].Files["audio/packs/cc0-chanter/Low-A.flac"]);
        Assert.Equal("audio/packs/kcb-ghb/Drones.flac", back.SoundPacks[1].Files["audio/packs/kcb-ghb/Drones.flac"]);
    }
}
