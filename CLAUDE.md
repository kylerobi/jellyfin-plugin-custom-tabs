# Working on this repository

Jellyfin plugin (C#, `src/Jellyfin.Plugin.CustomTabs/`) called **Tabs and Menus** (Custom Tabs up to 2.0.0) that adds custom tabs and menu links to the Jellyfin web client and edits its menus. The DLL, namespace, `CustomTabs/*` routes and settings file keep the old name on purpose, so settings carry over and other plugins still find it. This fork releases **Jellyfin 12** builds; 10.x users use the original author's catalog. See README.md for setup and behaviour.

## Test builds before pull requests

The maintainer installs and tests every plugin change on their own Jellyfin server **before** a pull request is opened:

1. Commit the change and push the working branch. **Don't open a PR yet.**
2. Build a test zip (below) and send it to the maintainer as a file. Say:
   - the version number
   - what changed and what to test
   - how to install it
3. If sending a file isn't possible, give them the link to the branch's `Build` workflow run instead. The same build is under **Artifacts** there as `custom-tabs_<version>`.
4. Open the PR only after the maintainer confirms the build works. If they report a problem, fix it on the same branch and repeat.

Changes that can't affect the DLL (docs only, for example) don't need a test build. Say so and open the PR directly.

### Version numbers

Test builds are numbered `<latest release>.<100 + commit count>`, e.g. `1.0.3.123`. CI uses the same rule, so a commit gets the same number wherever it's built.
- It's newer than the installed release, so Jellyfin loads the test build.
- It's older than the next release, which replaces it automatically.

### Building the test zip

The plugin targets .NET 10. Install the SDK with `apt-get install -y dotnet-sdk-10.0` if `dotnet --list-sdks` doesn't show 10.x.

```sh
latest=$(git describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null); latest=${latest#v}; latest=${latest:-0.3.0}
IFS=. read -r a b c _ <<< "$latest"
V="$a.$b.$c.$((100 + $(git rev-list --count HEAD)))"
dotnet publish src/Jellyfin.Plugin.CustomTabs/Jellyfin.Plugin.CustomTabs.csproj -c Release -o <scratch>/dist -p:JellyfinVersion=12.0.0 \
  -p:Version=$V -p:AssemblyVersion=$V -p:FileVersion=$V
(cd <scratch>/dist && zip -X <scratch>/custom-tabs_$V-test.zip Jellyfin.Plugin.CustomTabs.dll)
```

Build into a scratch folder, not the repository, and send the zip from a folder the maintainer can open.

To install a test build by hand:
1. Stop Jellyfin.
2. Unzip it so `Jellyfin.Plugin.CustomTabs.dll` sits in `plugins/Tabs and Menus_<version>/`.
3. Start Jellyfin and check that Dashboard → Plugins shows that version.

## Menu links and the plugins this one replaces

- Menu links came from the Custom Menu Links plugin. `MenuLinksHook` edits `/web/config.json` and `/web/index.html` as they are served (an `IStartupFilter`, so request paths include the base URL); `Inject/menuLinks.js` adds the token to that request and draws images and the top bar with one stylesheet. It must never change elements in Jellyfin's own menu, and any failure must serve the file unchanged. Without links the files are served untouched (`UsesMenuLinks`).
- `MovedSettings` runs when the plugin loads. It imports the links while the other plugin is loaded, and `MovedPlugins` uninstalls Custom Menu Links only once the import was saved. In that first start both are loaded, so its filter is wrapped (`UnlessTakenOver`); this needs a plugin name that sorts after "Custom Menu Links".
- Menu link plugins by other authors are never uninstalled without the administrator pressing the button in the settings, and only plugins that do nothing but add menu links belong in that list (`otherLinkPlugins` in `config.html`). They write their links into `config.json`, hence `MovedConfigJsonLinks`.
- Jellyfin only deletes old versions that have the newest one's name, and reading the catalogs (Update Plugins does) makes a replaced version active again. A catalog with the old name then leads to two loaded versions: every `CustomTabs/*` request fails and nothing is hidden. So `OneName` writes one name into every installed version's `meta.json`, on install, at the start and at the stop. When an older version is loaded all the same (updates from before 2.2.0), `RemoveOlder` restarts Jellyfin once; a marker file next to the settings prevents a loop, and Restart When Idle's hold is passed by (its keyed service `RestartWhenIdle.Original`). Never delete the folder of a loaded version: Jellyfin still lists it, and Update Plugins fails. Test updates with that task run between install and restart. The user menu's key for this plugin's own entry follows the name (`stock:tabs and menus`).
- Jellyfin App Guide adds its sidebar link through `CustomTabsPlugin.Instance` and `MenuLinks` (a `List` with `Name`, `Icon`, `Url`), so keep those names.
- Foldable sections (`Collapsible`, `StartCollapsed`): the choice is kept in localStorage `customTabs.folded` under `left:` or `user:` and the section's id, with how the section started then, so changing that setting makes older choices void. A section inside another (`Level` above 0) always folds, whatever `Collapsible` says. A nested section (`Nested`, with its own `Icon`/`ImageUrl`) is drawn as one entry that opens its entries; it needs a title, always folds, and has no divider before it (`joinsPrevious`). Clicks on a left menu heading must not reach Jellyfin, or its phone menu closes. Hidden user menu entries get `aria-disabled`, or the menu's arrow keys get stuck on them. The classic layout is `localStorage.layout` = `desktop-legacy`.
- Other plugins can put `data-menu-section="Name"` on their links (or a parent) in Jellyfin's left menu. When the left menu is edited, those links get a foldable section with that name (`markedLeftSection`, `splitMarked` in the settings). `data-menu-nested` makes that section a nested one by default (placed after Home), `data-menu-icon="name"` gives its icon and `data-menu-folded` starts it closed; `data-menu-inside="Name"` makes it start inside that section (`Libraries` is the one with the libraries, whatever its name); once the menu is saved, its place there counts. `data-menu-heading` marks the plugin's own entry for the group, which is left out here. Network Pages uses them all, so keep them.
- A section that holds only links another plugin marked follows that plugin live: name (`data-menu-title`, else the `data-menu-section` name, which only identifies it), icon and folding (`followMarks`, and `markOf` in the settings: keep the two rules alike). The administrator sets its place and the order of its entries here, nothing else; Network Pages has the other settings. Links no longer in the menu are kept as `gone`, so their order survives. Other plugins link to the Left menu tab with `&section=left` (`networks` is from older versions).
- Sections inside sections: the list stays flat and `Level` says how deep each one is (settings: `fixLevels`, `moveSection` move a section with everything inside it). `nestParts` works out parents and indents for both menus; a named empty section stays for what is inside it. New sections must never be placed between a section and its inner ones.
- Edited header icons (`HeaderIconOverrides`, `applyHeaderIconOverride`): an icon is known by its own name, so read names with `ownName`, never the attribute; the original is kept in `data-ct-own-*`. The original glyph is only hidden, and Jellyfin's tooltip is reworded as it opens. All of this also runs without any custom tabs.
- The Dashboard menu's folding item (`ensureDashboardGroup`): the pages belong to plugins whose `owner` is `kylerobi` or whose id is in `Helpers/CatalogPlugins.cs`; add a new plugin's id there. A plugin outside the public catalog joins by the owner in its own `meta.json`, never by name here. Administrators can't add plugins to it, on purpose. Jellyfin's links are only hidden, copies click them. Clicks on the item itself must not reach Jellyfin, or its phone menu closes. The page list goes to administrators only. It is always on and has no settings, on purpose.
- The edited Dashboard menu (`DashboardMenu`) is drawn by the left menu's code (`state.dash`). Entries are known by address (`stock:/dashboard/users`), so the language doesn't matter; Libraries and Playback have none and go by their icon (`stock:opens libraryaddicon`), and their pages only exist while they are open. The catalog's item isn't in the editor's list: `ensureDashboardGroup` puts it at `.customTabsCatalogPlace`, in the section with the Plugins page. The settings page can load before the menu is complete, hence the `customTabsDashboardMenu` event.
- `index.html` only links to the script (`CustomTabs/tabs.js?v=<hash>`, `Helpers/TabsScript.cs`), so browsers keep it until it changes. The link is relative (base URL) and must not be deferred: the script hides the unfinished header before Jellyfin draws it.
- The header is shown once what was there at the last two page loads is back (`expectedHeaderIcons`) and the logo is in its place, at most 0.7 to 1.2 seconds after this plugin's own part is done. Don't wait for a particular plugin; what is late fades in (`fadeLateItems`). Measure changes here with KefinTweaks and Jellyfin Enhanced, on a home page with libraries.
- Without File Transformation, `MenuLinksHook` puts the same patches (`TransformationPatches`) into `index.html` and the classic home page's chunk itself. `StartupService.Registered` says which of the two does it; never both.
- The other plugins of the catalog ask for this one: `docs/needs-tabs-and-menus.html` is the notice at the top of their settings pages (install, replace Custom Tabs, turn on, or restart). Change it here first, then copy it to them. It asks and never blocks. `first` in it is the first version called Tabs and Menus.
- `Helpers/SettingsFile.cs` reads and writes the settings instead of Jellyfin, whose shared serializer fails when two versions of a plugin are loaded at once and leaves the file empty. It writes a new file first and then swaps it in, and keeps copies of earlier settings (`.bak`, `.bak2`) that it uses when the file can't be read. Keep that, and test with two active versions in the plugins folder.
- The Dashboard item's icon is the catalog's logo, drawn in `currentColor`.
- Test updates by really installing over the released versions, and restart twice.

## Checking compatibility

- CI (`.github/workflows/build.yml`) builds the released .NET 10 / Jellyfin 12 DLL. The manifest's `targetAbi` is `12.0.0.0`, so only Jellyfin 12+ servers are offered it.
- To check a newer Jellyfin 12.x, build against its `Jellyfin.Controller` package, or load the built DLL with that package's assemblies and force-compile every method (`RuntimeHelpers.PrepareMethod`) to surface missing types or members.
- The project also builds for 10.11 and 10.10.7 (`-p:JellyfinVersion=10.11.0` or `10.10.7`); keep those compiling so changes can go back to the original repository.

## Releases

- Releases happen after the PR is merged, from the latest `main`. Claude publishes them with the **Publish release** button, but only after asking the maintainer and getting a yes each time:
  `gh api -X POST repos/kylerobi/jellyfin-plugin-tabs-and-menus/actions/workflows/build.yml/dispatches -f ref=main -f 'inputs[release_version]=X.Y.Z' -f 'inputs[changelog]=What changed, for people updating'`
  (or Actions → Build → Run workflow on `main`). The workflow creates the `vX.Y.Z` tag and release, then updates `manifest.json`. The maintainer can still release by creating a `vX.Y.Z` tag on GitHub.
- Don't delete or recreate a release after the workflow has run: the zip is attached to the original release, so a recreated one has no download and Jellyfin fails to install it.
- The release job refuses tags that aren't the latest commit on `main`, checks the uploaded zip, then commits the new version to `manifest.json` on `main`. Never edit `manifest.json` by hand except to remove a broken entry or reword a version's `changelog`.
- A release's version can't be reused. If a release goes wrong, release the next version.

## Changelogs

Jellyfin shows each version's `changelog` in its plugin catalog, so people can see why they should update. Write it for them: what changed or got fixed, in plain words, not how the code changed.
- **Release:** pass `inputs[changelog]` to the Publish release button. Left blank, `scripts/changelog.py` lists the commits since the last release that changed the plugin's source (docs, workflow and manifest commits are left out).
- **Beta:** the commits on `beta` that aren't on `main` yet are listed the same way.
- A commit whose subject doesn't suit users can carry its own text as one or more `Changelog: ...` lines in its message; `Changelog: none` leaves it out.
