<h1 align="center">Custom Tabs</h1>
<h2 align="center">A Jellyfin Plugin</h2>
<p align="center">
    <img alt="Logo" src="https://raw.githubusercontent.com/IAmParadox27/jellyfin-plugin-custom-tabs/main/src/logo.png" />
    <br />
	<br />
	<a href="https://github.com/IAmParadox27/jellyfin-plugin-custom-tabs">
		<img alt="GPL 3.0 License" src="https://img.shields.io/github/license/IAmParadox27/jellyfin-plugin-custom-tabs.svg" />
	</a>
	<a href="https://github.com/IAmParadox27/jellyfin-plugin-custom-tabs/releases">
		<img alt="Current Release" src="https://img.shields.io/github/release/IAmParadox27/jellyfin-plugin-custom-tabs.svg" />
	</a>
</p>

## Development Update - 20th August 2025

Hey all! Things are changing with my plugins are more and more people start to use them and report issues. In order to make it easier for me to manage I'm splitting bugs and features into different areas. For feature requests please head over to <a href="https://features.iamparadox.dev/">https://features.iamparadox.dev/</a> where you'll be able to signin with GitHub and make a feature request. For bugs please report them on the relevant GitHub repo and they will be added to the <a href="https://github.com/users/IAmParadox27/projects/1/views/1">project board</a> when I've seen them. I've found myself struggling to know when issues are made and such recently so I'm also planning to create a system that will monitor a particular view for new issues that come up and send me a notification which should hopefully allow me to keep more up to date and act faster on various issues.

As with a lot of devs, I am very momentum based in my personal life coding and there are often times when these projects may appear dormant, I assure you now that I don't plan to let these projects go stale for a long time, there just might be times where there isn't an update or response for a couple weeks, but I'll try to keep that better than it has been. With all new releases to Jellyfin I will be updating as soon as possible, I have already made a start on 10.11.0 and will release an update to my plugins hopefully not long after that version is officially released!

## Introduction
Custom Tabs is a Jellyfin plugin which allows users to add custom tabs, reorder all tabs, and change icons for all tabs to the horizontal bar at the top of the web client. A common use for this it to add a "Requests" tab.

The plugin has been inspired by, and makes use of the work done by, <a href="https://github.com/BobHasNoSoul/jellyfin-mods?tab=readme-ov-file#add-requests-tab">BobHasNoSoul</a>.

## Screenshot

Screenshots are from a stock Jellyfin 12.4 web client with no custom CSS.

<p align="center">
  <img src="docs/screenshots/header.png" width="720" alt="The Jellyfin header with three custom tabs beside the libraries, and one custom tab open">
</p>

<p align="center">
  <img src="docs/screenshots/phone.png" width="560" alt="On a phone: the More menu for header icons, and the side menu listing the custom tabs">
</p>

<p align="center">
  <img src="docs/screenshots/settings.png" width="720" alt="The Custom Tabs settings page: buttons for its sections at the top, a custom tab's card, and the Save button at the bottom">
</p>

<p align="center">
  <img src="docs/screenshots/user-menu.png" width="720" alt="The User menu section: the order of the entries added to the user menu, the option to hide entries that appear twice, and the option to edit the whole user menu with your own sections and links">
</p>

## Installation

### Prerequisites
- Jellyfin 12 or newer (for Jellyfin 10.10 or 10.11, use the original author's repository, see below).
- The following plugin is required, please follow its installation guide first:
    - File Transformation (https://github.com/IAmParadox27/jellyfin-plugin-file-transformation) at least v2.2.1.0. Without it no tabs are added, and the server log says so.

### Installation
1. In Jellyfin, open **Dashboard → Plugins → Repositories**, click **+**, and add:
   - Name: `KyleRobi`
   - URL: `https://raw.githubusercontent.com/kylerobi/jellyfin-plugin-repo/main/manifest.json`

   This one repository lists all of my Jellyfin plugins. It offers Custom Tabs for **Jellyfin 12**. On Jellyfin 10.10 or 10.11, add the original author's repository instead: `https://www.iamparadox.dev/jellyfin/plugins/manifest.json`
2. Install `Custom Tabs` from the Catalogue.
3. Restart Jellyfin.
4. In the admin dashboard, head to the "My Plugins" page and select "Custom Tabs"
5. You'll be presented with a settings screen where you can add custom tabs, name them how you wish and add content for each tab you wish to add.
6. Save the settings.
7. Force refresh your webpage (or app) and you should see your new sections instead of the original ones.

### FAQ

#### I've updated Jellyfin to latest version but I can't see the plugin available in the catalogue

The likelihood is the plugin hasn't been updated for that version of Jellyfin and the plugins are strictly 1 version compatible. Please wait until an update has been pushed. If you can see the version number in the release assets then please make an issue, but if its not in the assets, please wait. I know Jellyfin has updated, I'll update when I can.

## Example

<strong>Title: </strong>Requests

<strong>HTML Content:</strong>
```html
<style>
    :root {
        --save-gut: max(env(safe-area-inset-left), 3.3%);
    }
   @media only screen and (max-width: 990px) {
       .requestIframe{
           height: calc(100vh - 105.15px)!important;
           margin-top: -6.15px!important;
       }
   } 
    .requestIframe {
        width: 100%;
        height: calc(100vh - 50.716px);
        position: absolute;
        border: 0;
        margin-top: -20.716px;
    }
</style>
<div class="sections">
  <iframe class="requestIframe" src="{REQUESTS_URL}"></iframe>
</div>
```
<i><strong>Note:</strong> With the above `<style>` tags this will be applied to Jellyfin as a whole, to only affect the tab you're working on, you can surround with `#customTab_{index} { ... }` where `{index}` starts at 0 and counts up for every enabled custom tab. Disabled tabs are skipped, so turning a tab off changes the index of the tabs after it.</i>

## Icons and Images

The settings page has six sections, picked with the buttons at the top: **My tabs** (your custom tabs), **Tab order**, **Header icons**, **Left menu**, **User menu** and **General**. **Save** stays in view and saves all of them.

Each tab's settings are grouped into **Text**, **Placement**, **Icon** and **Content** sections. The **Enabled** switch at the top of each tab turns it off without deleting its settings. Saved tabs start collapsed; click a tab's title to show or hide its settings, or use **Expand all** and **Collapse all**.

### Tab order

Every row in both order lists has a switch to show or hide that tab or icon in the header, Jellyfin's own included. For a custom tab the switch is the same as its **Enabled** setting, which turns it off everywhere. Whether a tab appears in the side menu (the menu that opens from the menu button on small screens) is set separately, with **Show in the side menu** in the tab's ▾ panel; custom tabs also have it in their card's Placement section, which covers tabs placed as header icons too. Custom tabs also have **Show in the header** (in their card and their ▾ panel), so a custom tab can live only in the side menu or the user menu. The pinned user menu is always shown.

Each row in **Tab order** also has a ▾ button that opens that tab's settings. For Jellyfin's own tabs you can change the text, hide the text (the name becomes the tooltip), change the icon to a Material icon, an image URL or an uploaded image, or hide the icon. A renamed tab keeps its place in the order and its show/hide setting. These changes apply to the newer header layout; the side menu on small screens keeps the text. For a custom tab the panel links to its card, where those settings live.

The **Tab order** list numbers every tab in the header, Jellyfin's own (Home, Favorites and your libraries) and custom tabs together. Change a number or use the arrows to reorder, then save. This applies to the newer header layout, where libraries appear as tabs. In the classic layout the tab bar matches tabs to panels by position, so custom tabs always come after Home and Favorites there. Jellyfin's tabs are matched by their label, so if you rename a library, check its place in the list.

The **Header icon order** list does the same for the icon buttons on the right of the header: Jellyfin's own (search, cast and so on), icons added by other plugins, and tabs set to *Header icons (right)*. The server can't know which icons a header has, so the plugin notes the ones it sees in your browser's storage. Open the Jellyfin home page once in the same browser and they appear in this list. Icons are matched by their name (tooltip), or failing that by their element id or the Material icon they show; icons with none of these, such as some user avatars, stay at the end. Once an order is saved, icons that another plugin keeps in its own wrapper are moved in with Jellyfin's icons so they can be ordered one by one. This list works in both header layouts. On narrow screens (up to 1100px wide), the icon row scrolls sideways when it doesn't fit, so every icon stays reachable while the menu button and the profile picture (user menu) stay put at either end. The user menu always stays at the right end, so it isn't part of this list.

The **User menu order** list orders the entries you have put in the user menu (the profile picture): tabs with *Show in the user menu* ticked and header icons with *In user menu* ticked, in one list. They come below Jellyfin's own items, after a divider. Newer header layout only.

The **Left menu** section edits the menu that opens from the menu button at the left of the header. Turn on **Edit the left menu with the sections below** to split it into sections with optional headings, move entries between them, rename them, change their icons or images, hide them, remove duplicates and add your own links. **Reset to default sections** starts again from Home and Favorites, Browse, Libraries, More, Account and Admin. It applies on phones and other narrow screens, in the classic layout, and in the menu KefinTweaks adds on a computer. Entries that other plugins add are listed once you have opened the left menu in the same browser. Each person still only sees the libraries they can open, and links marked *Only show to administrators* aren't sent to anyone else.

Each tab can show an icon or an image alongside, or instead of, its text:

- **Icon**: a [Material icon](https://fonts.google.com/icons?icon.set=Material+Icons) name, such as `movie`, `live_tv` or `request_page`. Jellyfin already ships this icon font.
- **Image URL**: any image URL, such as a service's logo. If both are set, the image is used.
- **Upload image**: pick an image file from your computer instead of typing a URL. PNG, JPEG, GIF, WebP, SVG and ICO files up to 2 MB are supported. SVGs are served with a sandboxing Content-Security-Policy, so any scripts in them cannot run. The file is stored on the Jellyfin server in the plugin configurations folder, so it survives plugin updates, and it is deleted once no tab uses it and the settings are saved. Uploaded images are served without login so that browsers can display them, under a random, unguessable file name.
- **Placement**: *Tab bar (left)* adds a normal tab. *Header icons (right)* adds a button next to search and the user menu instead, showing the icon or image with the title as its tooltip. Clicking it opens the tab's content just like a normal tab.
- **Show in the user menu**: also lists the tab in the menu that opens from the profile picture (newer header layout), below Jellyfin's own items. It works with either placement. Untick **Show in the header** as well to have the tab only in the user menu. Off by default.
- **Hide text**: shows only the icon or image. The title is still used as the tooltip and the screen reader label. This option is ignored when no icon or image is set, so a tab is never blank. The mobile side menu always keeps the text.

### Link to the settings

Administrators get a **Custom Tabs** item that opens this plugin's settings page, in two places:

- the user menu (the profile picture in the header, newer header layout), under Jellyfin's Dashboard and Metadata Manager links
- the **Admin** section of Jellyfin's **Settings** page (classic layout, and the Settings item in the user menu)

It appears only where Jellyfin shows its own admin links, so other users never see it. It works even before any tab is set up. Untick **Link to these settings in the user menu** under **General** to remove it.

This is done by the plugin's own script, which the File Transformation plugin already injects into the web client (see Prerequisites). No other plugin is needed, Plugin Pages included.

### Theme-coloured images

Images (a URL or an upload) normally keep their own colours. Tick **Match the theme colour**, in a custom tab's Icon section or a Jellyfin tab's ▾ panel, to redraw the image in the tab text colour, so it follows Jellyfin's theme and its hover and selected states like the built-in icons. The image's detail is kept: its lightest parts get the full colour and darker parts a fainter shade, so a logo like a coloured disc with a symbol inside keeps the symbol. A one-colour image, such as a black silhouette, is filled in solid. Transparent areas stay clear, so it works best with a transparent background (PNG or SVG). Images from other websites only work if that site allows it (CORS); uploaded images always do. Material icons always use the theme colour.

### Default icons

A tab named **Anime**, whether a library or a custom tab, shows a cloud icon by default, drawn in the same colour as the other tabs. Setting your own icon or image for the tab, or hiding its icon, takes precedence. The defaults live in `defaultTabIcons` in `Inject/addCustomTabs.js` (a name and an alpha-mask image), so more can be added there.

## Custom CSS examples

Custom tabs are normal Jellyfin header tabs, so Jellyfin's Custom CSS (Dashboard → General → Branding) styles them like the built-in ones. [Jellyfin-CSS](https://github.com/kylerobi/Jellyfin-CSS) has an example theme with rounded, blurred pill tabs, and [docs/menus-tabs-and-others.md](https://github.com/kylerobi/Jellyfin-CSS/blob/main/docs/menus-tabs-and-others.md) describes how it styles the tabs and the side menu.

## Compatibility

- **Required:** Jellyfin 12 or newer and [File Transformation](https://github.com/IAmParadox27/jellyfin-plugin-file-transformation) (v2.2.1.0 or newer).
- **Optional plugins:** none are needed. It works next to [KefinTweaks](https://github.com/ranaldsgift/KefinTweaks) (its header tabs and menu are kept), [Jellyfin Enhanced](https://github.com/n00bcodr/Jellyfin-Enhanced) and the [JavaScript Injector](https://github.com/n00bcodr/Jellyfin-JavaScript-Injector). [Custom Menu Links](https://github.com/kylerobi/jellyfin-plugin-custom-menu-links) adds links to the side menu, which this plugin doesn't.
- **Tested with:** Jellyfin 12.4 in Docker, with File Transformation 3.0.3.0, Jellyfin Enhanced 12.20.0.0 and KefinTweaks (the main branch of 2026-12-26, default settings). The JavaScript Injector 4.2.0.0 was installed too, but with no scripts in it. Not tested: [KefinTweaks Local](https://github.com/kylerobi/jellyfin-plugin-kefintweaks-local), Media Bar, Plugin Pages, Jellyfin before 12 with this fork.

## Security

- Only administrators can change the tabs, the menu entries and the images. Everyone who can reach the web client gets the result.
- **A custom tab's HTML runs in every user's browser, with their sign-in.** That includes scripts and iframes you put in a tab. Only paste content you trust, and only give administrator access to people you trust.
- Uploaded images (PNG, JPEG, GIF, WebP, SVG, ICO, up to 2 MB) are served at `/CustomTabs/Images/...` without signing in, because the web client loads images without sending a sign-in. SVG files are sent with a sandboxing Content-Security-Policy, so scripts inside them don't run. Don't upload anything private.
- The plugin makes no requests to other servers; an image URL or iframe address you type is loaded by each visitor's browser.

## Issues
If you find an issue with any of the sections or usage of the plugin, please open an issue on GitHub. Please make sure to check the closed issues in case your issue has already been resolved, and also make sure to check the other plugins available from me as another plugin may have experienced the same issue.
