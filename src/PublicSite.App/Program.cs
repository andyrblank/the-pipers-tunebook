using Microsoft.AspNetCore.Components.Web;
using Microsoft.AspNetCore.Components.WebAssembly.Hosting;
using PublicSite.App;
using PublicSite.App.Services;

var builder = WebAssemblyHostBuilder.CreateDefault(args);
builder.RootComponents.Add<App>("#app");
builder.RootComponents.Add<HeadOutlet>("head::after");

builder.Services.AddScoped(_ => new HttpClient { BaseAddress = new Uri(builder.HostEnvironment.BaseAddress) });
builder.Services.AddScoped<CatalogStore>();
builder.Services.AddScoped<SessionStore>();
builder.Services.AddScoped<LocalEngraverService>();
builder.Services.AddScoped<PrefsService>();

await builder.Build().RunAsync();
