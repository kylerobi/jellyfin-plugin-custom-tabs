<h1 align="center">Tabs and Menus</h1>
<h2 align="center">A Jellyfin Plugin</h2>
<p align="center">
    <img alt="Tabs and Menus" src="src/logo.png" width="420" />
    <br />
    <br />
    <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/kylerobi/jellyfin-plugin-tabs-and-menus.svg" /></a>
    <a href="https://github.com/kylerobi/jellyfin-plugin-tabs-and-menus/releases/latest"><img alt="Current release" src="https://img.shields.io/github/v/release/kylerobi/jellyfin-plugin-tabs-and-menus.svg" /></a>
</p>

Tabs and Menus adds your own tabs and menu links to the Jellyfin web client, such as a request page, a calendar or a help page. It also lets you arrange the rest of the navigation: the order, names and icons of Jellyfin's own tabs, the header icons, the left menu, the user menu and the menu of the Dashboard. Everything is set up on one page in the Dashboard.

It was called **Custom Tabs** up to version 2.0.0, and now includes the **Custom Menu Links** plugin. See [Updating](#updating-from-custom-tabs-or-custom-menu-links).

<p align="center">
  <img src="docs/screenshots/home.png" width="800" alt="The Jellyfin home page with Requests, Calendar and Stats tabs beside the libraries, and a Help icon beside the search button">
</p>

*Requests, Calendar, Stats and the Help icon are custom tabs. All screenshots show a stock Jellyfin 12.4 with no custom CSS and made-up titles.*

## Contents

- [What it does](#what-it-does)
- [Installation](#installation)
- [Updating from Custom Tabs or Custom Menu Links](#updating-from-custom-tabs-or-custom-menu-links)
- [Getting started](#getting-started)
- [Settings](#settings): [My tabs](#my-tabs), [Tab order](#tab-order), [Header icons](#header-icons), [Left menu](#left-menu), [Menu links](#menu-links), [User menu](#user-menu), [General](#general)
- [Icons and images](#icons-and-images)
- [Small screens and full headers](#small-screens-and-full-headers)
- [Example: a Requests tab](#example-a-requests-tab)
- [Compatibility](#compatibility)
- [Security and privacy](#security-and-privacy)
- [Troubleshooting](#troubleshooting)
- [Credits](#credits)

## What it does

| | |
| --- | --- |
| **Your own tabs** | Each tab shows HTML you write, including an embedded website. It can sit in the tab bar, among the header icons, in the side menu, in the user menu, or in several of them. |
| **Tab order** | Reorder, rename, hide and change the icons of every tab, including Home, Favorites and your libraries. |
| **Header icons** | Reorder or hide the icons on the right, including those added by other plugins, or move them into the user menu. |
| **Left menu** | Split it into sections, reorder, rename and hide entries, change their icons, remove duplicates and add links. |
| **Menu links** | Your own links in the left menu, and in the top bar if you like. |
| **User menu** | The same for the menu behind the profile picture. |
| **More menu** | Tabs and icons that don't fit move into one menu, so the search button and profile picture stay in view. |
| **Icons and images** | A Material icon, an image address or an uploaded image, which can follow the theme's colour. |
| **A steady header** | The header fades in once it is complete, instead of filling up piece by piece. |

The menu editors are off until you turn them on.

## Installation

You need **Jellyfin 12 or newer**. No other plugin is needed.

**Coming from Custom Tabs**, this fork's or the original author's? Install Tabs and Menus over it. It replaces Custom Tabs at the next restart and keeps your tabs, images and settings.

1. In Jellyfin, open **Dashboard → Plugins → Repositories**, click **+**, and add:
   - Name: `KyleRobi`
   - URL: `https://raw.githubusercontent.com/kylerobi/jellyfin-plugin-repo/main/manifest.json`
2. Install **Tabs and Menus** from the catalog.
3. Restart Jellyfin.

**On Jellyfin 10.10 or 10.11**, use the original author's repository instead: `https://www.iamparadox.dev/jellyfin/plugins/manifest.json`. That is the original plugin, without the features added in this version.

## Updating from Custom Tabs or Custom Menu Links

- **Custom Tabs** updates in place. Your tabs, order and menus stay as they are, and the old version is removed.
- **From 2.1.0 or earlier**, Jellyfin may restart a second time by itself. That happens when it still had the old version loaded beside the new one, and it finishes the update.
- **Custom Menu Links** is no longer needed. When Tabs and Menus starts, it brings over the links, their images and the settings, then uninstalls Custom Menu Links. Its settings file stays on the server.
- **Menu link plugins by other authors:** links from [Menu Links](https://github.com/Jchasa/jellyfin-plugin-menulinks) and [pcmodder2001's Custom Menu Links](https://github.com/pcmodder2001/jellyfin-plugin-menulinks) are brought over once. Those plugins stay installed until you press **Uninstall** under **Menu links**.

Links from a Custom Menu Links that was turned off or already uninstalled are brought over switched off.

## Getting started

1. Open the settings: **Tabs and Menus** in the Dashboard's menu (under **KyleRobi Catalog** when you have more of the catalog's plugins), or **Tabs and Menus** in the menu behind your profile picture.
2. Under **My tabs**, click **Add new Tab**.
3. Fill in **Display Text**, a **Material icon name** such as `calendar_month`, and the **HTML Content** to show. There is a [ready-made example](#example-a-requests-tab) below.
4. Click **Save**, then refresh the page.

<p align="center">
  <img src="docs/screenshots/tab-open.png" width="800" alt="The Calendar tab open, showing its own content under the header">
</p>

## Settings

The buttons at the top switch between the seven sections. **Save** stays in view and saves all of them. The small **i** beside an option explains it.

### My tabs

<p align="center">
  <img src="docs/screenshots/settings-my-tabs.png" width="620" alt="The settings of one custom tab: text, placement, icon and content">
</p>

Each tab has a card. Click its title to open or close it.

| Setting | What it does |
| --- | --- |
| **Enabled** | Turns the tab off without losing its settings. |
| **Display Text** | The tab's name. |
| **Hide text (show only the icon)** | The name becomes the tooltip. Ignored if there is no icon or image. The side menu always shows the name. |
| **Show this tab in** | **Tab bar (left)** is a normal tab. **Header icons (right)** is a button beside the search icon. Both open the same content. |
| **Show in the header** | Untick it to have the tab only in the side menu or user menu. |
| **Show in the side menu** | Lists the tab in the menu that opens from the menu button. |
| **Show in the user menu** | Lists the tab in the menu behind the profile picture. |
| **Material icon name**, **Image URL**, **Upload image**, **Match the theme colour** | See [Icons and images](#icons-and-images). |
| **HTML Content** | What the tab shows when it is open. |

### Tab order

<p align="center">
  <img src="docs/screenshots/settings-tab-order.png" width="620" alt="The Tab order list with Jellyfin's tabs and custom tabs numbered together, and the options of the Movies tab open">
</p>

Jellyfin's tabs and yours are numbered in one list. Change a number or use the arrows to move a tab, and use the switch to hide it from the header. For a custom tab, the switch is the same as **Enabled**, so it turns the tab off everywhere.

The **▾** button opens more options. For Jellyfin's own tabs you can change or hide the text, change or hide the icon, and choose whether the tab is listed in the side menu. For a custom tab it leads to its card.

- The order applies to the newer header layout, where libraries are tabs. In the classic layout, custom tabs always come after Home and Favorites.
- Jellyfin's tabs are recognised by name. If you rename a library in Jellyfin, check its place in this list.

### Header icons

<p align="center">
  <img src="docs/screenshots/settings-header-icons.png" width="620" alt="The Header icon order list, with a switch, an order number and an In user menu box for each icon">
</p>

Arranges and edits the icons on the right of the header: Jellyfin's own, those added by other plugins, and your tabs set to **Header icons (right)**. The switch hides an icon. **In user menu** moves it to the menu behind the profile picture, where it still opens the same popup. The profile picture itself always stays at the right end.

The **▾** button gives an icon another name, another Material icon or your own image (see [Icons and images](#icons-and-images)). The new name also shows in the More menu and the user menu. **Put back the original** undoes it. An icon you replace always looks the same, so Cast, for example, no longer changes while it is connected.

The list shows the icons seen in your browser. If it is empty, open the Jellyfin home page once in the same browser and come back.

### Left menu

<p align="center">
  <img src="docs/screenshots/left-menu.png" width="620" alt="The left menu before and after editing: afterwards it is split into Watch, Plan and Support sections and has a House rules link">
</p>

*Left: Jellyfin's menu with custom tabs. Right: the same menu arranged into sections, with an extra link.*

Tick **Edit the left menu with the sections below** to arrange the menu that opens from the menu button. You can:

- split it into sections, with or without a heading
- let people fold a section by clicking its heading, and choose whether it starts open or closed. Each browser remembers what was chosen, until you change how the section starts
- show a section as one entry, with a name and icon of its own, that opens to show its entries nested below it
- put a section inside the one above it with **→**, and take it out again with **←** (two levels deep). It shows below that section's entries and folds with it. It also opens and closes by itself, and you choose whether it starts open or closed
- move entries within a section or to another one
- hide entries, rename them, or give them another icon or image
- add your own links
- hide entries that appear twice

<p align="center">
  <img src="docs/screenshots/settings-left-menu.png" width="620" alt="The Left menu settings, with a card for each section and its entries">
</p>

<p align="center">
  <img src="docs/screenshots/left-menu-nested.png" width="230" alt="The left menu with a Watch section that holds Movies, Shows and an entry called Anime and more, opened to show Anime, Music and Audiobooks below it">
</p>

*A section that folds, with a second section inside it shown as one entry.*

**Add link** adds a link to a Jellyfin page (such as `#/home`) or a full web address. It can open in a new tab, or be shown to administrators only.

<p align="center">
  <img src="docs/screenshots/settings-menu-link.png" width="620" alt="The options of a link in the left menu: name, address, open in a new tab, only show to administrators, icon and image">
</p>

- This applies on phones and other narrow screens, in the classic layout, and in the menu KefinTweaks adds on a computer.
- People still only see the libraries they can open, and only administrators see administrator entries.
- Entries that other plugins add are listed after you open the left menu once in the same browser.
- With the [Network Pages](https://github.com/kylerobi/jellyfin-plugin-network-pages) plugin installed, its networks are a section here like any other. It starts inside **Libraries**, unless you already saved your left menu with it somewhere else. Move it, and put its entries in the order you like. Its name, icon and how many networks it lists are set in Network Pages.
- **Reset to default sections** starts again with sensible sections and keeps your links.

### Menu links

Your own links, such as a request site or a status page, in the menu that opens from the menu button. They open in a new tab. You don't need to turn on editing of the left menu for this. When it is on, the links are listed there too, so you can move them to any section.

| Setting | What it does |
| --- | --- |
| **Name**, **Address** | The text, and a full `https://` address or a path on your server such as `/guide`. |
| **Also show in the top bar** | Adds a button to the top bar (newer layout, wide screens). |
| **Icon**, **Image**, **Match the theme colour** | See [Icons and images](#icons-and-images). |
| **Show the links with Home and Favorites** | Puts the links in the same group, instead of a section of their own between two dividers. |
| **Also show links from the web client's config.json** | Keeps links you added to `config.json` by hand, after these. |

Once there is a menu link, all links in `config.json` are only sent to people who are signed in. The file itself isn't changed.

### User menu

<p align="center">
  <img src="docs/screenshots/user-menu.png" width="700" alt="The user menu before and after editing: afterwards it has Account, More and Admin headings, a renamed entry and a Server status link">
</p>

*Left: Jellyfin's menu with a custom tab added. Right: the same menu arranged into sections, with a renamed entry and an extra link.*

There are two ways to use this section:

- **User menu order** sorts the tabs and header icons you have put in the user menu. They come after Jellyfin's own items.
- **Edit the user menu with the sections below** arranges the whole menu, with the same options as the [left menu](#left-menu).

**Hide entries that appear twice** works with either one. The user menu options apply to the newer header layout.

<p align="center">
  <img src="docs/screenshots/settings-user-menu.png" width="620" alt="The User menu settings, with the order list at the top and the sections of the whole menu below">
</p>

### General

<p align="center">
  <img src="docs/screenshots/settings-general.png" width="620" alt="The General settings: a link to the settings in the user menu, and fading in the header when it has loaded">
</p>

- **Link to these settings in the user menu** adds a **Tabs and Menus** item to the user menu and to the Admin section of Jellyfin's Settings page. Only administrators see it.
- **Fade in the header when it has loaded** keeps the tabs and icons hidden for a moment, until they are all in place. An icon that another plugin adds much later fades in by itself. It applies to the newer header layout, from a browser's second visit on.

### Dashboard menu

<p align="center">
  <img src="docs/screenshots/dashboard-menu-edited.png" width="200" alt="An edited Dashboard menu: Users comes first, Live TV is one entry inside Devices, and an entry called Playback tools holds two plugins">
  <img src="docs/screenshots/settings-dashboard-menu.png" width="520" alt="The Dashboard menu settings, with a card for each section, one of them inside the Plugins section">
</p>

Arranges the menu on the left of the Dashboard, for administrators. It works like the **Left menu** settings: tick **Edit the Dashboard menu with the sections below**, then change the order, put sections inside others, let them fold, move, rename or hide entries, change their icons, and add your own links. The menu changes as soon as you save.

- To nest entries, add a section, choose **One entry that opens**, move the entries to it, and use → to put it inside the section above it.
- Libraries and Playback move together with the pages that open under them.
- Hiding an entry only takes it out of the menu. Its page still works.
- The page of a plugin you install later joins the section with the Plugins page.
- **KyleRobi Catalog** holds the pages of the catalog's plugins, this one included, once there are at least two. It opens and closes with a click, starts closed, and always stays in the section with the Plugins page.

<p align="center">
  <img src="docs/screenshots/dashboard-menu.png" width="250" alt="The Dashboard menu with the KyleRobi Catalog item open, listing the settings pages of the installed plugins from the catalog">
</p>

## Icons and images

<p align="center">
  <img src="docs/screenshots/icons.png" width="560" alt="Four tabs: one with a Material icon, one with an image in its own colours, one with the same image in the theme colour, and one with only an icon">
</p>

- **Material icon:** a name from [Google's Material Icons](https://fonts.google.com/icons?icon.set=Material+Icons), such as `movie`, `live_tv` or `request_page`. Jellyfin already includes them. Names from other icon sets don't work.
- **Image:** a web address or an uploaded file (PNG, JPEG, GIF, WebP, SVG or ICO, up to 2 MB). If both an icon and an image are set, the image is used.
- **Match the theme colour:** redraws an image in the theme's text colour, so it looks like the built-in icons. It works best with a transparent background. Images from another website only work if that site allows it (CORS); uploaded ones always do.

A tab named **Anime** gets a cloud icon by default, whether it's a library or a custom tab. Set your own icon to replace it, or hide the icon under **Tab order**.

## Small screens and full headers

Tabs and icons that don't fit move into a **More** (•••) menu, and come back when there is room. Search and the profile picture stay in the header.

<p align="center">
  <img src="docs/screenshots/more-menu.png" width="700" alt="A medium-wide window with the More menu open, listing the Stats and Help tabs, SyncPlay and Cast to Device">
</p>

On phones, tabs are listed in the side menu, as Jellyfin does with its own.

<p align="center">
  <img src="docs/screenshots/phone.png" width="560" alt="On a phone: the More menu for header icons, and the side menu listing the custom tabs">
</p>

## Example: a Requests tab

This shows another website, such as a request page, inside a tab. Set **Display Text** to `Requests`, paste this into **HTML Content**, and replace `{REQUESTS_URL}` with its address. The other site has to allow being embedded, and has to use `https` if your Jellyfin does.

```html
<style>
    .requestIframe {
        display: block;
        width: 100%;
        height: calc(100vh - 56px);
        border: 0;
    }
</style>
<iframe class="requestIframe" src="{REQUESTS_URL}"></iframe>
```

**Styling a tab:** a `<style>` block applies to all of Jellyfin, not only your tab. To limit it, start your rules with `#customTab_{index}`, where `{index}` counts your enabled tabs from 0 in the order they appear under **My tabs**. Turning a tab off changes the index of the tabs after it.

**Styling the header:** custom tabs are normal header tabs, so Jellyfin's custom CSS (**Dashboard → Branding**) styles them like the built-in ones. [Jellyfin-CSS](https://github.com/kylerobi/Jellyfin-CSS) has an example theme, and [its notes on menus and tabs](https://github.com/kylerobi/Jellyfin-CSS/blob/main/docs/menus-tabs-and-others.md) explain how it does it.

## Compatibility

- **Required:** Jellyfin 12 or newer.
- **Works alongside:** [File Transformation](https://github.com/IAmParadox27/jellyfin-plugin-file-transformation) v2.2.1.0 or newer (used when it's installed), [KefinTweaks](https://github.com/ranaldsgift/KefinTweaks) and its skins, and [Jellyfin Enhanced](https://github.com/n00bcodr/Jellyfin-Enhanced). None of them is needed.
- **Tested with:** Jellyfin 12.4 in Docker, File Transformation 3.0.3.0, Restart When Idle, the other plugins of the KyleRobi catalog, Jellyfin Enhanced 12.20.0.0 and the KefinTweaks main branch of December 2026, at window widths from 393 to 1,920 pixels.
- **Known limit:** with KefinTweaks' Abyss skin, the KefinTweaks menu button overlaps the server logo. This comes from the skin's own layout.

## Security and privacy

- **A tab's HTML runs in every user's browser, with their sign-in.** That includes scripts and embedded pages. Only paste content you trust, and only give administrator access to people you trust.
- Only administrators can change the settings or upload images.
- Tab names, contents, menu entries and menu links are only sent to people who are signed in, and are cleared from the browser when they sign out. Links marked **Only show to administrators** aren't sent to anyone else.
- **Uploaded images can be opened without signing in** by anyone who has their exact address, because browsers load images without a sign-in. File names are random, but don't upload anything private. SVG files are served so that scripts inside them can't run.
- The plugin's own server code contacts no other servers. If you use an image or an embedded page from another website, each visitor's browser loads it from there.

## Troubleshooting

| Problem | What to try |
| --- | --- |
| No custom tabs appear | Check that Tabs and Menus is active under Dashboard → Plugins, restart Jellyfin, then refresh the page without the cache (Ctrl+F5). |
| A change doesn't show up | Refresh the page. In an app, close it fully and open it again. |
| Hidden tabs are back or links appear twice after an update | Two versions are loaded. Restart Jellyfin once more, then refresh the page. |
| A tab's icon is missing | The name may not be in Google's Material Icons set. Copy it from the [icon list](https://fonts.google.com/icons?icon.set=Material+Icons), using `_` for spaces. |
| An embedded page stays empty | The other site may not allow embedding, or it uses `http` while Jellyfin uses `https`. The browser's console says which. |
| An icon or menu entry from another plugin isn't listed in the settings | Open the home page and that menu once in the same browser, then reopen the settings. |
| The plugin isn't in the catalog | This version needs Jellyfin 12 or newer. See [Installation](#installation) for older versions. |

If something doesn't work, [open an issue](https://github.com/kylerobi/jellyfin-plugin-tabs-and-menus/issues) with your Jellyfin version, browser, and any red errors from the browser's console.

## Credits

Tabs and Menus is a version of [Custom Tabs by IAmParadox27](https://github.com/IAmParadox27/jellyfin-plugin-custom-tabs), updated for Jellyfin 12 with more features. The original was inspired by, and uses work from, [BobHasNoSoul's jellyfin-mods](https://github.com/BobHasNoSoul/jellyfin-mods?tab=readme-ov-file#add-requests-tab). It is licensed under the [GPL 3.0](LICENSE).
