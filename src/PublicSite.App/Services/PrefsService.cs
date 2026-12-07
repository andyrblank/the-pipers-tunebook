using Microsoft.JSInterop;

namespace PublicSite.App.Services;

/// <summary>Manages persisted UI preferences (theme, letters visibility, dim paper) and browser download/print helpers.</summary>
public sealed class PrefsService(IJSRuntime js) : IAsyncDisposable
{
    private const string ThemeKey = "pt:theme";
    private const string ViewKey = "pt:view";
    private const string DimKey = "pt:dim";

    private IJSObjectReference? _module;
    private bool _loaded;

    public string Theme { get; private set; } = "light";
    public bool ShowLetters { get; private set; } = true;
    public bool DimPaper { get; private set; }

    public event Action? OnChanged;

    private async Task<IJSObjectReference> ModuleAsync() =>
        _module ??= await js.InvokeAsync<IJSObjectReference>("import", "./js/browser-interop.js");

    public async Task EnsureLoadedAsync()
    {
        if (_loaded) return;
        _loaded = true;
        try
        {
            var mod = await ModuleAsync();
            var storedTheme = await mod.InvokeAsync<string?>("getPref", ThemeKey);
            if (storedTheme is "dark" or "light")
            {
                Theme = storedTheme;
            }
            else
            {
                Theme = await mod.InvokeAsync<bool>("effectiveDark") ? "dark" : "light";
            }
            await mod.InvokeVoidAsync("applyTheme", Theme);

            var storedView = await mod.InvokeAsync<string?>("getPref", ViewKey);
            ShowLetters = storedView != "plain";
            DimPaper = await mod.InvokeAsync<string?>("getPref", DimKey) == "1";
        }
        catch (JSException)
        {
            // Keep defaults when JS interop is unavailable (e.g. unit tests).
        }
    }

    public async Task ToggleThemeAsync()
    {
        Theme = Theme == "dark" ? "light" : "dark";
        var mod = await ModuleAsync();
        await mod.InvokeVoidAsync("applyTheme", Theme);
        await mod.InvokeVoidAsync("setPref", ThemeKey, Theme);
        OnChanged?.Invoke();
    }

    public async Task SetShowLettersAsync(bool showLetters)
    {
        if (ShowLetters == showLetters) return;
        ShowLetters = showLetters;
        var mod = await ModuleAsync();
        await mod.InvokeVoidAsync("setPref", ViewKey, showLetters ? "letters" : "plain");
        OnChanged?.Invoke();
    }

    public async Task SetDimPaperAsync(bool dim)
    {
        if (DimPaper == dim) return;
        DimPaper = dim;
        var mod = await ModuleAsync();
        await mod.InvokeVoidAsync("setPref", DimKey, dim ? "1" : null);
        OnChanged?.Invoke();
    }

    public async Task DownloadTextFileAsync(string filename, string content, string mimeType = "text/plain;charset=utf-8")
    {
        var mod = await ModuleAsync();
        await mod.InvokeVoidAsync("downloadTextFile", filename, content, mimeType);
    }

    public async Task PrintSvgPagesAsync(IReadOnlyList<string> pagesHtml, string keyLine)
    {
        var mod = await ModuleAsync();
        await mod.InvokeVoidAsync("printSvgPages", pagesHtml, keyLine);
    }

    public async ValueTask DisposeAsync()
    {
        if (_module is not null)
        {
            try { await _module.DisposeAsync(); } catch (JSDisconnectedException) { }
        }
    }
}
