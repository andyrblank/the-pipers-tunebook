# Adding a tune

A tune is a folder in `tunes/` named after its slug (lower-case words joined by hyphens), containing a `tune.json` and
either its `.bww` files or a multi-part `.bwwm` file:

```json
{
  "title": "An Example March",
  "type": "4/4 March",
  "composer": "Traditional",
  "parts": [
    { "name": "Piper 1", "bww": ["example-piper-1.bww"] },
    { "name": "Piper 2", "bww": ["example-piper-2.bww"] }
  ]
}
```

Or referencing a `.bwwm` arrangement directly:

```json
{
  "title": "An Example March",
  "type": "4/4 March",
  "composer": "Traditional",
  "bwwm": "example.bwwm"
}
```

## Checks & Guidelines

1. **Good-faith sharing:** Make sure tunes contributed to `tunes/` are traditional, written by you, or shared with
   permission. All music on the site is covered by the footer's good-faith disclaimer and contact link.
2. **Valid `tune.json`:** `title` and either `parts` or `bwwm` are required (not both). Optional `melody` and `setting`
   fields may be included for attribution notes. Unknown JSON fields are refused by the build so typos are caught early.
3. **Clean `.bww` / `.bwwm` files:** Run `SiteBuilder` to ensure files parse without diagnostics and check any bar-length
   warnings. Multi-part tunes with compatible single-file parts will automatically produce a `.bwwm` download and
   pre-engraved stacked scores.
