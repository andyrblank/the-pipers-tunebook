# Adding a tune

A tune is a folder in `tunes/` named after its slug (lower-case words joined by hyphens), holding its `.bww` file(s)
and a `tune.json`:

```json
{
  "title": "An Example March",
  "type": "March",
  "composer": "Traditional",
  "melody": "Traditional; printed in <a collection>, <year>.",
  "setting": { "by": "Your Name", "licence": "CC0-1.0", "source": "Written for this site" },
  "parts": [ { "name": "Melody", "bww": ["an-example-march.bww"] } ]
}
```

## The rules (the build checks the fields; a reviewer checks the facts)

1. **The melody is in the public domain.** It was published in 1930 or earlier and its composer died in 1955 or
   earlier, or it is traditional. Say why in `melody`.
2. **You may share the setting.** The `.bww` is a separate work from the melody: its gracenotes, embellishments and
   harmony were written by someone. It is fine when you wrote it yourself, copied it from a collection that is itself
   in the public domain (name it in `setting.source`), or its author dedicated it to the public domain or licensed it
   under CC BY 4.0. Settings from tune collections, band books and websites usually are **not** fine, even when the
   melody is old.
3. **The licence is `CC0-1.0` or `CC-BY-4.0`.** New settings written for this site use CC0.
4. **The `.bww` parses cleanly.** Run the build: it refuses parse errors and reports bars that don't add up.

When in doubt, leave the tune out and ask in the pull request. `docs/tune-rights.md` is the review of the first
candidates.
