using BwwRender;

namespace PublicSite.App.Services;

public sealed class ComposerPart
{
    public required string Id { get; set; }
    public required string Name { get; set; }
    public string? Description { get; set; }
    public required string FileName { get; init; }
    public required string BwwText { get; init; }
    public required BwwTune Tune { get; init; }
    public required IReadOnlyList<string> Problems { get; init; }
    public required PartShape Shape { get; init; }
    public bool PlaysTogether { get; set; } = true;
    public bool Stacks { get; set; } = true;
    public string? CompatibilityReason { get; set; }
}

public sealed class SessionArrangement
{
    public required string Id { get; init; }
    public required string Title { get; init; }
    public required string Type { get; init; }
    public required string Composer { get; init; }
    public required List<LocalEngravedPart> Parts { get; init; }
    public Dictionary<string, LocalScoreResult> ScoreCache { get; } = new(StringComparer.Ordinal);

    public string BuildBwwmXml() => BwwmWriter.Write(
        Parts.OrderBy(p => p.Order)
            .Select(p => new BwwmPartInput(p.Id, p.Name, p.Description, p.Order, p.BwwText))
            .ToList());
}

/// <summary>
/// Holds in-memory locally opened .bww/.bwwm arrangements and the Path 1 Multi-BWW Composer state.
/// Pure C# (no JS dependency) so xUnit tests can exercise all BWWM workflows directly.
/// </summary>
public sealed class SessionStore
{
    private readonly List<SessionArrangement> _arrangements = [];
    private readonly List<ComposerPart> _composer = [];
    private int _nextId = 1;

    public IReadOnlyList<SessionArrangement> Arrangements => _arrangements;
    public IReadOnlyList<ComposerPart> ComposerParts => _composer;

    public event Action? OnChanged;

    public SessionArrangement? GetArrangement(string id) =>
        _arrangements.FirstOrDefault(a => string.Equals(a.Id, id, StringComparison.OrdinalIgnoreCase));

    public IReadOnlyList<string> AddFilesToComposer(IEnumerable<(string FileName, byte[] Bytes)> files)
    {
        var errors = new List<string>();
        foreach (var (fileName, bytes) in files)
        {
            var parsed = LocalEngraverService.ParseSingleBww(fileName, bytes);
            if (!parsed.Ok || parsed.Tune is null || parsed.BwwText is null || parsed.Shape is null)
            {
                errors.Add(parsed.Error ?? $"Could not read '{fileName}'.");
                continue;
            }

            var index = _composer.Count + 1;
            var stem = Path.GetFileNameWithoutExtension(fileName);
            var defaultName = string.IsNullOrWhiteSpace(parsed.Tune.Title)
                ? $"Part {index}"
                : _composer.Count == 0 ? "Part 1 (Melody)" : $"Part {index} ({stem})";
            var id = UniqueId(stem, index);

            _composer.Add(new ComposerPart
            {
                Id = id,
                Name = defaultName,
                FileName = fileName,
                BwwText = parsed.BwwText,
                Tune = parsed.Tune,
                Problems = parsed.Problems,
                Shape = parsed.Shape,
            });
        }

        RecomputeComposerCompatibility();
        OnChanged?.Invoke();
        return errors;
    }

    public void MoveComposerPart(int index, int delta)
    {
        var target = index + delta;
        if (index < 0 || index >= _composer.Count || target < 0 || target >= _composer.Count) return;
        (_composer[index], _composer[target]) = (_composer[target], _composer[index]);
        RecomputeComposerCompatibility();
        OnChanged?.Invoke();
    }

    public void RemoveComposerPart(int index)
    {
        if (index < 0 || index >= _composer.Count) return;
        _composer.RemoveAt(index);
        RecomputeComposerCompatibility();
        OnChanged?.Invoke();
    }

    public void UpdateComposerPart(int index, string name, string? description)
    {
        if (index < 0 || index >= _composer.Count) return;
        _composer[index].Name = string.IsNullOrWhiteSpace(name) ? $"Part {index + 1}" : name.Trim();
        _composer[index].Description = string.IsNullOrWhiteSpace(description) ? null : description.Trim();
        RecomputeComposerCompatibility();
        OnChanged?.Invoke();
    }

    public void ClearComposer()
    {
        _composer.Clear();
        OnChanged?.Invoke();
    }

    public void LoadArrangementIntoComposer(SessionArrangement arrangement)
    {
        _composer.Clear();
        foreach (var part in arrangement.Parts.OrderBy(p => p.Order))
        {
            var parsed = BwwParser.Parse(part.BwwText);
            _composer.Add(new ComposerPart
            {
                Id = part.Id,
                Name = part.Name,
                Description = part.Description,
                FileName = $"{Slugify(part.Name)}.bww",
                BwwText = part.BwwText,
                Tune = parsed.Tune,
                Problems = part.Problems,
                Shape = part.Shape,
            });
        }
        RecomputeComposerCompatibility();
        OnChanged?.Invoke();
    }

    public string BuildComposerBwwmXml()
    {
        var inputs = _composer.Select((p, i) => new BwwmPartInput(p.Id, p.Name, p.Description, i + 1, p.BwwText)).ToList();
        return BwwmWriter.Write(inputs);
    }

    public void RecomputeComposerCompatibility()
    {
        if (_composer.Count == 0) return;
        var reference = _composer[0];
        reference.PlaysTogether = true;
        reference.Stacks = true;
        reference.CompatibilityReason = null;

        for (var i = 1; i < _composer.Count; i++)
        {
            var candidate = _composer[i];
            var compat = PartCompatibility.Check(reference.Name, [reference.Shape], candidate.Name, [candidate.Shape]);
            candidate.PlaysTogether = compat.PlaysTogether;
            candidate.Stacks = compat.Stacks;
            candidate.CompatibilityReason = compat.Reason;
        }
    }

    public async Task<(bool Ok, string? Error, SessionArrangement? Arrangement)> OpenSingleBwwAsync(
        string fileName, byte[] bytes, LocalEngraverService engraver, CancellationToken ct = default)
    {
        var parsed = LocalEngraverService.ParseSingleBww(fileName, bytes);
        if (!parsed.Ok || parsed.Tune is null || parsed.BwwText is null || parsed.Shape is null)
            return (false, parsed.Error, null);

        var fallback = Path.GetFileNameWithoutExtension(fileName);
        var engraved = await engraver.EngraveBwwPartAsync(
            "melody", "Melody", null, 1, 1, fallback, parsed.BwwText, parsed.Tune, parsed.Problems, parsed.Shape,
            playsTogether: true, stacks: true, compatibilityReason: null, ct);
        if (!engraved.Ok || engraved.Part is null)
            return (false, engraved.Error, null);

        var arrangement = AddOrReplaceArrangement(new SessionArrangement
        {
            Id = $"local-{_nextId++}",
            Title = engraved.Part.Title,
            Type = engraved.Part.Type,
            Composer = engraved.Part.Composer,
            Parts = [engraved.Part],
        });
        return (true, null, arrangement);
    }

    public async Task<(bool Ok, string? Error, SessionArrangement? Arrangement)> OpenBwwmAsync(
        string fileName, byte[] bytes, LocalEngraverService engraver, CancellationToken ct = default)
    {
        var text = BwwText.Decode(bytes, out _);
        if (text is null)
            return (false, $"{fileName} is not a text file, so it can't be a .bwwm arrangement.", null);

        BwwmDocument doc;
        try
        {
            doc = BwwmReader.Read(text);
        }
        catch (InvalidDataException ex)
        {
            return (false, ex.Message, null);
        }

        var parts = new List<LocalEngravedPart>(doc.Parts.Count);
        var shapes = new List<PartShape>(doc.Parts.Count);
        var fallback = Path.GetFileNameWithoutExtension(fileName);

        for (var i = 0; i < doc.Parts.Count; i++)
        {
            var p = doc.Parts[i];
            if (BwwLimits.CheckText(p.Bww) is { } tooLarge)
                return (false, $"Part '{p.Name}': {tooLarge.Message}", null);

            var tune = p.Parsed.Tune;
            var shape = PartShape.FromTune(tune);
            shapes.Add(shape);
            var compat = i == 0
                ? new PartCompatibilityResult(true, true, null)
                : PartCompatibility.Check(doc.Parts[0].Name, [shapes[0]], p.Name, [shape]);

            var problems = p.Parsed.Diagnostics.Concat(BwwLimits.CheckTune(tune))
                .Select(d => $"Line {d.Line}, column {d.Column}: {d.Message}")
                .Concat(BarCheck.Run(tune).Select(b => $"Bar check: {b.Message}"))
                .ToList();

            var engraved = await engraver.EngraveBwwPartAsync(
                p.Id, p.Name, p.Description, p.Order, i + 1, fallback, p.Bww, tune, problems, shape,
                compat.PlaysTogether, compat.Stacks, compat.Reason, ct);
            if (!engraved.Ok || engraved.Part is null)
                return (false, engraved.Error, null);
            parts.Add(engraved.Part);
        }

        var first = parts[0];
        var arrangement = AddOrReplaceArrangement(new SessionArrangement
        {
            Id = $"local-{_nextId++}",
            Title = string.IsNullOrWhiteSpace(first.Title) ? fallback : first.Title,
            Type = first.Type,
            Composer = first.Composer,
            Parts = parts,
        });
        return (true, null, arrangement);
    }

    public async Task<(bool Ok, string? Error, SessionArrangement? Arrangement)> CommitComposerToSessionAsync(
        LocalEngraverService engraver, CancellationToken ct = default)
    {
        if (_composer.Count == 0)
            return (false, "Add at least one .bww file first.", null);

        RecomputeComposerCompatibility();
        var parts = new List<LocalEngravedPart>(_composer.Count);
        for (var i = 0; i < _composer.Count; i++)
        {
            var c = _composer[i];
            var fallback = Path.GetFileNameWithoutExtension(c.FileName);
            var engraved = await engraver.EngraveBwwPartAsync(
                c.Id, c.Name, c.Description, i + 1, i + 1, fallback, c.BwwText, c.Tune, c.Problems, c.Shape,
                c.PlaysTogether, c.Stacks, c.CompatibilityReason, ct);
            if (!engraved.Ok || engraved.Part is null)
                return (false, engraved.Error, null);
            parts.Add(engraved.Part);
        }

        var first = parts[0];
        var arrangement = AddOrReplaceArrangement(new SessionArrangement
        {
            Id = $"local-{_nextId++}",
            Title = first.Title,
            Type = first.Type,
            Composer = first.Composer,
            Parts = parts,
        });
        return (true, null, arrangement);
    }

    private SessionArrangement AddOrReplaceArrangement(SessionArrangement arrangement)
    {
        _arrangements.Insert(0, arrangement);
        OnChanged?.Invoke();
        return arrangement;
    }

    private string UniqueId(string stem, int index)
    {
        var baseId = Slugify(stem);
        if (string.IsNullOrWhiteSpace(baseId)) baseId = $"part-{index}";
        var id = baseId;
        var n = 2;
        while (_composer.Any(p => string.Equals(p.Id, id, StringComparison.Ordinal)))
            id = $"{baseId}-{n++}";
        return id;
    }

    private static string Slugify(string text)
    {
        var chars = text.ToLowerInvariant().Select(c => char.IsLetterOrDigit(c) ? c : '-').ToArray();
        return string.Join('-', new string(chars).Split('-', StringSplitOptions.RemoveEmptyEntries));
    }
}
