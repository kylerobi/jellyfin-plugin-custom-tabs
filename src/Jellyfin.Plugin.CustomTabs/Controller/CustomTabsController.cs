using System.Linq;
using Jellyfin.Plugin.CustomTabs.Configuration;
using Jellyfin.Plugin.CustomTabs.Helpers;
using Jellyfin.Plugin.CustomTabs.Services;
using MediaBrowser.Common.Plugins;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.CustomTabs.Controller
{
    [ApiController]
    [Route("[controller]")]
    public class CustomTabsController : ControllerBase
    {
        private readonly IPluginManager m_plugins;

        public CustomTabsController(IPluginManager plugins)
        {
            m_plugins = plugins;
        }

        [Authorize]
        [HttpGet("Config")]
        public ActionResult<TabConfig[]> GetTabConfigs()
        {
            return Ok(CustomTabsPlugin.Instance.Configuration.GetEnabledTabs());
        }

        [Authorize]
        [HttpGet("Order")]
        public ActionResult GetTabOrder()
        {
            PluginConfiguration config = CustomTabsPlugin.Instance.Configuration;
            return Ok(new
            {
                Tabs = config.TabOrder,
                HeaderIcons = config.HeaderIconOrder,
                HiddenTabs = config.HiddenTabs,
                HiddenHeaderIcons = config.HiddenHeaderIcons,
                UserMenuHeaderIcons = config.UserMenuHeaderIcons,
                UserMenuOrder = config.UserMenuOrder,
                HiddenDrawerTabs = config.HiddenDrawerTabs,
                TabOverrides = config.TabOverrides,
                HeaderIconOverrides = config.HeaderIconOverrides,
                ShowSettingsLink = config.ShowSettingsLink,
                FadeInHeader = config.FadeInHeader,
                // The KyleRobi catalog's plugins share one item in the Dashboard's menu
                DashboardGroup = User.IsInRole("Administrator")
                    ? new
                    {
                        Pages = CatalogPlugins.PageNames(m_plugins)
                    }
                    : null,
                UserMenu = ForCurrentUser(config.UserMenu),
                LeftMenu = ForCurrentUser(config.LeftMenu),
                DashboardMenu = User.IsInRole("Administrator") ? config.DashboardMenu : null
            });
        }

        // Links for administrators only aren't sent to anyone else
        private UserMenuConfig ForCurrentUser(UserMenuConfig menu)
        {
            if (User.IsInRole("Administrator") || !menu.Items.Any(item => item.AdminOnly))
            {
                return menu;
            }

            return new UserMenuConfig
            {
                Enabled = menu.Enabled,
                RemoveDuplicates = menu.RemoveDuplicates,
                Sections = menu.Sections,
                Items = menu.Items.Where(item => !item.AdminOnly).ToArray()
            };
        }

        // The links and how to show them, for menuLinks.js
        [Authorize]
        [HttpGet("MenuLinks")]
        public ActionResult GetMenuLinks()
        {
            PluginConfiguration config = CustomTabsPlugin.Instance.Configuration;
            var links = (config.MenuLinks ?? new List<MenuLink>())
                .Where(MenuLinksHook.IsShown)
                .Select(link =>
                {
                    string image = (link.ImageUrl ?? string.Empty).Trim();
                    bool hasImage = MenuLinksHook.IsSafeImage(image);
                    return new
                    {
                        Name = link.Name.Trim(),
                        Url = link.Url.Trim(),
                        Icon = (link.Icon ?? string.Empty).Trim(),
                        ImageUrl = hasImage ? image : string.Empty,
                        TintImage = hasImage && link.TintImage,
                        link.ShowInHeader
                    };
                })
                .ToList();
            Response.Headers["Cache-Control"] = "no-store";
            return Ok(new { config.JoinMainSection, Links = links });
        }

        [AllowAnonymous]
        [HttpGet("menuLinks.js")]
        public ActionResult GetMenuLinksScript()
        {
            Stream? stream = typeof(CustomTabsPlugin).Assembly
                .GetManifestResourceStream(typeof(CustomTabsPlugin).Namespace + ".Inject.menuLinks.js");
            if (stream == null)
            {
                return NotFound();
            }

            Response.Headers["Cache-Control"] = "public, max-age=86400";
            return File(stream, "application/javascript; charset=utf-8");
        }

        // The script for the tabs and menus. It holds no settings, so it is the
        // same for everyone and can be read before signing in.
        [AllowAnonymous]
        [HttpGet("tabs.js")]
        public ActionResult GetTabsScript([FromQuery] string? v)
        {
            // The address changes with the script. An address from another
            // version gets this script too, but isn't kept.
            Response.Headers["Cache-Control"] = v == TabsScript.Version ? "public, max-age=31536000, immutable" : "no-store";
            Response.Headers["Vary"] = "Accept-Encoding";
            bool gzip = Request.Headers["Accept-Encoding"].ToString().Contains("gzip", StringComparison.OrdinalIgnoreCase);
            if (gzip)
            {
                Response.Headers["Content-Encoding"] = "gzip";
            }

            return File(gzip ? TabsScript.Compressed : TabsScript.Content, "application/javascript; charset=utf-8");
        }

        // Admin only: the raw image bytes are the request body.
        [Authorize(Policy = "RequiresElevation")]
        [HttpPost("Images")]
        [RequestSizeLimit(TabImageStore.MaxBytes)]
        public async Task<ActionResult> UploadImage()
        {
            using MemoryStream buffer = new MemoryStream();
            await Request.Body.CopyToAsync(buffer, HttpContext.RequestAborted).ConfigureAwait(false);

            if (buffer.Length == 0)
            {
                return BadRequest("The upload was empty.");
            }

            if (buffer.Length > TabImageStore.MaxBytes)
            {
                return StatusCode(StatusCodes.Status413PayloadTooLarge, "Images must be 2 MB or smaller.");
            }

            byte[] data = buffer.ToArray();
            string? extension = TabImageStore.DetectExtension(data);
            if (extension == null)
            {
                return BadRequest("Only PNG, JPEG, GIF, WebP, SVG and ICO images are supported.");
            }

            if (extension == "png" && !TabImageStore.IsCompletePng(data))
            {
                return BadRequest("This PNG file is incomplete or damaged, so only part of it would show. Try exporting or downloading it again.");
            }

            string fileName = TabImageStore.Save(data, extension);
            return Ok(new { Url = TabImageStore.UrlPrefix + fileName });
        }

        // Browsers fetch <img> sources without Jellyfin's auth header, so this
        // has to be anonymous. File names are random and unguessable.
        [AllowAnonymous]
        [HttpGet("Images/{fileName}")]
        public ActionResult GetImage([FromRoute] string fileName)
        {
            if (!TabImageStore.IsValidFileName(fileName))
            {
                return NotFound();
            }

            string path = Path.Combine(TabImageStore.Folder, fileName);
            if (!System.IO.File.Exists(path))
            {
                return NotFound();
            }

            Response.Headers["X-Content-Type-Options"] = "nosniff";
            // Inside <img> an SVG never runs scripts, but opening its URL
            // directly would. This policy blocks scripts and anything else
            // active while still allowing inline styles and gradients.
            Response.Headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";
            Response.Headers["Cache-Control"] = "public, max-age=31536000, immutable";
            return PhysicalFile(path, TabImageStore.GetContentType(fileName));
        }
    }
}
