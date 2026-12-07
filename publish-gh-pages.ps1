<#
.SYNOPSIS
  Builds the static site into ./site and force-pushes it to the gh-pages branch.
#>
param(
    [switch]$SkipBuild,
    [switch]$ExcludeSamples,
    [string]$BaseHref = "/the-pipers-tunebook/",
    [string]$Contact = "",
    [string]$Remote = "origin",
    [string]$Branch = "gh-pages"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Push-Location $root

try {
    if (-not $SkipBuild) {
        $renderRoot = Resolve-Path (Join-Path $root "..\bww-render")
        Write-Host "==> Publishing PublicSite.App..."
        dotnet publish (Join-Path $root "src\PublicSite.App\PublicSite.App.csproj") -c Release
        if ($LASTEXITCODE -ne 0) { throw "PublicSite.App publish failed with exit code $LASTEXITCODE." }

        $argsList = @("--tunes", "tunes")
        if (-not $ExcludeSamples -and (Test-Path (Join-Path $root "samples"))) {
            $argsList += @("--tunes", "samples")
        }
        $argsList += @(
            "--out", "site",
            "--app", (Join-Path $root "src\PublicSite.App\bin\Release\net10.0\publish\wwwroot"),
            "--base-href", $BaseHref,
            "--verovio-js", (Join-Path $renderRoot "native\out\verovio-js")
        )
        if (-not [string]::IsNullOrWhiteSpace($Contact)) {
            $argsList += @("--contact", $Contact)
        }

        Write-Host "==> Building static site into ./site..."
        dotnet run --project src/SiteBuilder -c Release -- @argsList
        if ($LASTEXITCODE -ne 0) { throw "SiteBuilder failed with exit code $LASTEXITCODE." }
    }

    $siteDir = Join-Path $root "site"
    if (-not (Test-Path $siteDir)) {
        throw "site/ folder does not exist. Run without -SkipBuild first."
    }

    # Prevent GitHub Pages Jekyll from ignoring _framework/ (needed for Open a .bww).
    $nojekyll = Join-Path $siteDir ".nojekyll"
    if (-not (Test-Path $nojekyll)) {
        New-Item -ItemType File -Path $nojekyll -Force | Out-Null
    }

    $remoteUrl = (git remote get-url $Remote).Trim()
    $sourceSha = (git rev-parse --short HEAD).Trim()

    $tmpGit = Join-Path ([System.IO.Path]::GetTempPath()) ("gh-pages-" + [System.Guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Path $tmpGit | Out-Null

    try {
        Write-Host "==> Pushing ./site to $Remote/$Branch (from $sourceSha)..."
        git --git-dir="$tmpGit" --work-tree="$siteDir" init -b $Branch | Out-Null
        git --git-dir="$tmpGit" --work-tree="$siteDir" add -A
        git --git-dir="$tmpGit" --work-tree="$siteDir" commit -m "Publish site from $sourceSha" | Out-Null
        git --git-dir="$tmpGit" push --force $remoteUrl "${Branch}:${Branch}"
        if ($LASTEXITCODE -ne 0) { throw "git push failed with exit code $LASTEXITCODE." }
    }
    finally {
        Remove-Item -Recurse -Force $tmpGit -ErrorAction SilentlyContinue
    }
}
finally {
    Pop-Location
}
