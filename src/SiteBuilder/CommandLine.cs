namespace PublicSite.SiteBuilder;

internal abstract record Command;

/// <summary>Build the site.</summary>
internal sealed record BuildCommand(BuildOptions Options) : Command;

/// <summary>Serve a built site on the loopback address.</summary>
internal sealed record ServeCommand(string Folder, int Port) : Command;

/// <summary>The arguments were wrong; <paramref name="Message"/> says how.</summary>
internal sealed record CommandError(string Message) : Command;

/// <summary>Reads the command line: <c>site-builder [build options]</c> or <c>site-builder serve [folder] [port]</c>.</summary>
internal static class CommandLine
{
    public const string DefaultFolder = "site";
    public const int DefaultPort = 5080;
    public const string DefaultContact = "https://github.com/andyrblank/the-pipers-tunebook/issues";
    /// <summary>The SIP port: browsers refuse to connect to it, so a page served there never loads.</summary>
    public const int BlockedPort = 5060;

    public static Command Parse(IReadOnlyList<string> args)
    {
        if (args.Count > 0 && args[0] == "serve") return ParseServe(args);
        if (args.Count > 0 && args[0] == "build") return ParseBuild(args.Skip(1).ToArray());
        return ParseBuild(args);
    }

    private static Command ParseServe(IReadOnlyList<string> args)
    {
        if (args.Count > 4) return new CommandError("serve takes at most a folder and a port: site-builder serve [folder] [port].");
        var folder = DefaultFolder;
        var port = DefaultPort;
        var i = 1;
        if (i < args.Count && args[i] != "--port")
        {
            folder = args[i++];
        }

        if (i < args.Count)
        {
            var portArg = args[i];
            if (portArg == "--port")
            {
                if (++i >= args.Count) return Needs("--port");
                portArg = args[i];
            }
            if (i + 1 < args.Count) return new CommandError("serve takes at most a folder and a port: site-builder serve [folder] [port].");
            if (!int.TryParse(portArg, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out port) || port is < 1 or > 65535)
                return new CommandError($"'{portArg}' is not a port (1 to 65535).");
        }

        return port == BlockedPort
            ? new CommandError($"Port {BlockedPort} is blocked by browsers (it is the SIP port), so a page served there never loads. Use another port; the default is {DefaultPort}.")
            : new ServeCommand(folder, port);
    }

    private static Command ParseBuild(IReadOnlyList<string> args)
    {
        var tunes = new List<string>();
        var o = new BuildOptions();
        for (var i = 0; i < args.Count; i++)
        {
            var option = args[i];
            string? Next() => i + 1 < args.Count ? args[++i] : null;
            string? value;
            switch (option)
            {
                case "--tunes": value = Next(); if (value is null) return Needs(option); tunes.Add(value); break;
                case "--out": value = Next(); if (value is null) return Needs(option); o = o with { Out = value }; break;
                case "--app": value = Next(); if (value is null) return Needs(option); o = o with { App = value }; break;
                case "--base-href": value = Next(); if (value is null) return Needs(option); o = o with { BaseHref = value }; break;
                case "--contact": value = Next(); if (value is null) return Needs(option); o = o with { Contact = value }; break;
                case "--verovio-js": value = Next(); if (value is null) return Needs(option); o = o with { VerovioJs = value }; break;
                case "--verovio-data": value = Next(); if (value is null) return Needs(option); o = o with { VerovioData = value }; break;
                case "--verovio-library": value = Next(); if (value is null) return Needs(option); o = o with { VerovioLibrary = value }; break;
                default: return new CommandError($"Unknown argument '{option}'. See the top of Program.cs.");
            }
        }

        return new BuildCommand(o with { TuneFolders = tunes.Count > 0 ? tunes : ["tunes"] });
    }

    private static CommandError Needs(string option) => new($"{option} needs a value.");
}
