using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Jellyfin.Plugin.CustomTabs.Configuration;
using Jellyfin.Plugin.CustomTabs.Helpers;
using Jellyfin.Plugin.CustomTabs.Model;
using MediaBrowser.Common.Net;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.CustomTabs.Services;

/// <summary>Puts <see cref="MenuLinksHook"/> in front of Jellyfin's own request pipeline.</summary>
public class MenuLinksStartupFilter : IStartupFilter
{
    private readonly MenuLinksHook _hook;

    public MenuLinksStartupFilter(MenuLinksHook hook)
    {
        _hook = hook;
    }

    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
    {
        app.Use((context, nextStep) => _hook.InvokeAsync(context, nextStep));
        next(app);
    };
}

/// <summary>
/// Adds the plugin's links to the "menuLinks" list of the web client's config.json as Jellyfin serves it. The web client
/// shows that list in its sidebar menu (in every layout), so nothing in the web client's files is changed and the links
/// survive container and web client updates. Anyone can open config.json, so the links are only in it for a signed-in user:
/// menuLinks.js sends the user's token with the request (the web client itself doesn't).
/// </summary>
public partial class MenuLinksHook
{
    private readonly IServerConfigurationManager _serverConfig;
    private readonly ILogger<MenuLinksHook> _logger;

    public MenuLinksHook(IServerConfigurationManager serverConfig, ILogger<MenuLinksHook> logger)
    {
        _serverConfig = serverConfig;
        _logger = logger;
    }

    private string BaseUrl
    {
        get
        {
            var b = (((NetworkConfiguration)_serverConfig.GetConfiguration("network")).BaseUrl ?? string.Empty).Trim().TrimEnd('/');
            return b.Length == 0 || b.StartsWith('/') ? b : "/" + b;
        }
    }

    public async Task InvokeAsync(HttpContext context, Func<Task> next)
    {
        var config = CustomTabsPlugin.Instance?.Configuration;
        var method = context.Request.Method;
        var tabs = !StartupService.Registered;
        if (config is null || !(config.UsesMenuLinks || tabs) || !(HttpMethods.IsGet(method) || HttpMethods.IsHead(method)))
        {
            await next().ConfigureAwait(false);
            return;
        }

        var path = context.Request.Path.Value ?? string.Empty;
        string baseUrl;
        try
        {
            baseUrl = BaseUrl;
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Couldn't read the base URL");
            baseUrl = string.Empty;
        }

        var local = path.StartsWith(baseUrl, StringComparison.OrdinalIgnoreCase) ? path[baseUrl.Length..] : null;
        Func<byte[], byte[]?>? edit = null;
        if (config.UsesMenuLinks && string.Equals(local, "/web/config.json", StringComparison.OrdinalIgnoreCase))
        {
            var signedIn = await IsSignedInAsync(context).ConfigureAwait(false);
            edit = bytes => AddLinks(bytes, config, signedIn);
        }
        else if (string.Equals(local, "/web/", StringComparison.OrdinalIgnoreCase) || string.Equals(local, "/web/index.html", StringComparison.OrdinalIgnoreCase))
        {
            // The script asks for the links once someone is signed in, and draws links that have an image.
            edit = bytes =>
            {
                var edited = config.UsesMenuLinks ? AddScript(bytes, baseUrl) : null;
                return (tabs ? AddTabs(edited ?? bytes) : null) ?? edited;
            };
        }
        else if (tabs && local is not null && HomeChunk().IsMatch(local))
        {
            edit = AddTabPlaces;
        }

        if (edit is null)
        {
            await next().ConfigureAwait(false);
            return;
        }

        try
        {
            await ServeAsync(context, edit, next).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Never break the web client because of this plugin.
            _logger.LogError(ex, "Tabs and Menus couldn't edit {Path}", local);
        }
    }

    /// <summary>Whether the request carries the token of a signed-in user.</summary>
    private async Task<bool> IsSignedInAsync(HttpContext context)
    {
        if (context.Request.Headers.Authorization.Count == 0)
        {
            return false;
        }

        try
        {
            var auth = await context.RequestServices.GetRequiredService<IAuthService>().Authenticate(context.Request).ConfigureAwait(false);
            return auth.IsAuthenticated;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // An expired token or a disabled user: treated like anyone who isn't signed in.
            _logger.LogDebug(ex, "config.json was asked for with a token that isn't valid");
            return false;
        }
    }

    private static async Task ServeAsync(HttpContext context, Func<byte[], byte[]?> edit, Func<Task> next)
    {
        // Ask for the plain file so it can be edited: no compression, no 304, no ranges.
        var headers = context.Request.Headers;
        headers.Remove("Accept-Encoding");
        headers.Remove("If-None-Match");
        headers.Remove("If-Modified-Since");
        headers.Remove("Range");

        var original = context.Response.Body;
        using var buffer = new MemoryStream();
        context.Response.Body = buffer;
        try
        {
            await next().ConfigureAwait(false);
        }
        finally
        {
            context.Response.Body = original;
        }

        var bytes = buffer.ToArray();
        var encoded = context.Response.Headers.ContentEncoding.Count > 0;
        if (context.Response.StatusCode == StatusCodes.Status200OK && !encoded)
        {
            byte[]? edited = null;
            try
            {
                edited = edit(bytes);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // Serve the file unchanged.
                _ = ex;
            }

            if (edited is not null)
            {
                bytes = edited;
                context.Response.Headers.ETag = default;
                context.Response.Headers.LastModified = default;
                context.Response.Headers.CacheControl = "no-store";
            }
        }

        context.Response.ContentLength = bytes.Length;
        if (!HttpMethods.IsHead(context.Request.Method))
        {
            await original.WriteAsync(bytes, context.RequestAborted).ConfigureAwait(false);
        }
    }

    /// <summary>index.html with the script for the tabs and menus, or null when File Transformation already added it.</summary>
    private static byte[]? AddTabs(byte[] bytes)
    {
        var html = Encoding.UTF8.GetString(bytes);
        return html.Contains("window.customTabsPlugin", StringComparison.Ordinal) || !html.Contains("</body>", StringComparison.Ordinal)
            ? null
            : Encoding.UTF8.GetBytes(TransformationPatches.IndexHtml(new PatchRequestPayload { Contents = html }));
    }

    /// <summary>The classic home page's part of the web client with places for the tabs.</summary>
    private static byte[]? AddTabPlaces(byte[] bytes)
    {
        var script = Encoding.UTF8.GetString(bytes);
        return script.Contains("customTab_0", StringComparison.Ordinal)
            ? null
            : Encoding.UTF8.GetBytes(TransformationPatches.HomeHtmlChunk(new PatchRequestPayload { Contents = script }));
    }

    [GeneratedRegex("^/web/home-html\\.[^/]*\\.chunk\\.js$", RegexOptions.IgnoreCase)]
    private static partial Regex HomeChunk();

    private string? _version;

    /// <summary>index.html with this plugin's script tag, or null to serve it unchanged.</summary>
    private byte[]? AddScript(byte[] bytes, string baseUrl)
    {
        var html = Encoding.UTF8.GetString(bytes);
        const string Marker = "data-custom-menu-links";
        if (html.Contains(Marker, StringComparison.Ordinal) || html.IndexOf("<html", StringComparison.OrdinalIgnoreCase) < 0)
        {
            return null;
        }

        _version ??= typeof(MenuLinksHook).Assembly.GetName().Version?.ToString() ?? "1";
        var tag = $"<script defer {Marker} src=\"{baseUrl}/CustomTabs/menuLinks.js?v={_version}\"></script>";
        // In front of the web client's own scripts, so it is ready before they ask for config.json.
        var at = html.IndexOf("<script", StringComparison.OrdinalIgnoreCase);
        var headEnd = html.IndexOf("</head>", StringComparison.OrdinalIgnoreCase);
        if (at < 0 || (headEnd >= 0 && at > headEnd))
        {
            at = headEnd;
        }

        html = at >= 0 ? html.Insert(at, tag) : html + tag;
        return Encoding.UTF8.GetBytes(html);
    }

    /// <summary>
    /// The config.json with the plugin's links added, or null to serve it unchanged. Without a signed-in user the list is
    /// empty, including links the administrator put in the file by hand.
    /// </summary>
    internal static byte[]? AddLinks(byte[] json, PluginConfiguration config, bool signedIn)
    {
        JsonObject? root;
        try
        {
            root = JsonNode.Parse(json, documentOptions: new JsonDocumentOptions { CommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true }) as JsonObject;
        }
        catch (JsonException)
        {
            return null;
        }

        if (root is null)
        {
            return null;
        }

        var links = new JsonArray();
        foreach (var link in signedIn ? config.MenuLinks ?? new List<MenuLink>() : new List<MenuLink>())
        {
            var item = ToJson(link);
            if (item is not null)
            {
                links.Add(item);
            }
        }

        if (signedIn && config.KeepConfigJsonLinks && root["menuLinks"] is JsonArray existing)
        {
            foreach (var old in existing)
            {
                if (config.MovedConfigJsonLinks.Any(moved => IsSame(old, moved)))
                {
                    continue;
                }

                links.Add(old?.DeepClone());
            }
        }

        root["menuLinks"] = links;
        return Encoding.UTF8.GetBytes(root.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
    }

    private static bool IsSame(JsonNode? item, MenuLink link)
        => item is JsonObject entry
            && string.Equals(entry["name"]?.ToString().Trim(), link.Name, StringComparison.Ordinal)
            && string.Equals(entry["url"]?.ToString().Trim(), link.Url, StringComparison.Ordinal);

    /// <summary>Whether a link is complete and switched on, so it goes in the menu.</summary>
    internal static bool IsShown(MenuLink link)
        => link.Enabled && (link.Name ?? string.Empty).Trim().Length > 0 && IsSafeUrl((link.Url ?? string.Empty).Trim());

    /// <summary>An uploaded image, or an http(s) address.</summary>
    internal static bool IsSafeImage(string url)
    {
        if (url.StartsWith(TabImageStore.UrlPrefix, StringComparison.Ordinal))
        {
            return TabImageStore.IsValidFileName(url[TabImageStore.UrlPrefix.Length..]);
        }

        return url.Length > 0 && !url.Any(char.IsControl) && Uri.TryCreate(url, UriKind.Absolute, out var uri)
            && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps);
    }

    private static JsonObject? ToJson(MenuLink link)
    {
        if (!IsShown(link))
        {
            return null;
        }

        var name = link.Name.Trim();
        var url = link.Url.Trim();
        var item = new JsonObject { ["name"] = name, ["url"] = url };
        var icon = (link.Icon ?? string.Empty).Trim();
        if (IconName().IsMatch(icon))
        {
            item["icon"] = icon;
        }

        return item;
    }

    /// <summary>http(s) addresses and paths on this server only, so a link can never run script.</summary>
    internal static bool IsSafeUrl(string url)
    {
        if (url.Length == 0 || url.Any(char.IsControl))
        {
            return false;
        }

        if (url.StartsWith('/') || url.StartsWith('#') || url.StartsWith('?'))
        {
            return !url.StartsWith("//", StringComparison.Ordinal) || Uri.TryCreate("https:" + url, UriKind.Absolute, out _);
        }

        return Uri.TryCreate(url, UriKind.Absolute, out var uri)
            && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps);
    }

    [GeneratedRegex("^[a-z0-9_]{1,64}$")]
    internal static partial Regex IconName();
}
