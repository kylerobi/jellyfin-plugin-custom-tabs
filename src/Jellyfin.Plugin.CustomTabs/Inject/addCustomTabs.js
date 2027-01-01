// Scope everything in a check to avoid re-declaring the plugin
if (typeof window.customTabsPlugin == 'undefined') {

    // Define the plugin on the window object for universal access
    window.customTabsPlugin = {
        initialized: false,
        currentPage: null,
        renderedTabs: new WeakSet(),
        tabConfigs: {},
        configs: null,
        configPromise: null,
        tabOrder: [],
        headerIconOrder: [],
        hiddenTabs: [],
        hiddenDrawerTabs: [],
        tabOverrides: {},
        headerIconOverrides: {},
        hiddenHeaderIcons: [],
        userMenuHeaderIcons: [],
        userMenuOrder: [],
        modernObserver: null,
        modernPending: false,
        modernMutating: false,

        // Tab configs are user content and must never be rendered for guests
        isAuthenticated: function() {
            if (typeof ApiClient === 'undefined') {
                return false;
            }

            if (typeof ApiClient.getCurrentUserId === 'function') {
                return !!ApiClient.getCurrentUserId();
            }

            return typeof ApiClient.accessToken === 'function' && !!ApiClient.accessToken();
        },

        // Kicks off the process
        init: function() {
            console.log('CustomTabs: Initializing plugin');

            if (typeof ApiClient === 'undefined') {
                setTimeout(() => this.init(), 200);
                return;
            }

            if (!this.isAuthenticated()) {
                console.debug('CustomTabs: No authenticated user, skipping');
                this.updateSignedOut();
                this.removeInjectedTabs();
                return;
            }

            // Works whether or not any tabs are set up, so the settings stay
            // one click away
            this.startSettingsLink();

            // Jellyfin 12's Modern layout renders its own React header and hides the
            // legacy .skinHeader tab bar, so the legacy injection never becomes visible.
            if (this.isModernLayout()) {
                this.initModern();
                return;
            }

            // The legacy header is shared by every page, so the right-hand
            // buttons go in regardless of which page is showing.
            this.loadConfigs().then((configs) => {
                this.ensureIconStyles();
                this.ensureLegacyHeaderButtons(configs);
            });

            this.waitForUI();
        },

        // At the start of a page the signed-in user and the header come a little
        // after this script. Looks for them often, so the tabs are there with
        // the header instead of at the next navigation event.
        startEarly: function() {
            const t0 = performance.now();
            const timer = window.setInterval(() => {
                if (this.headerSynced || performance.now() - t0 > 10000) {
                    window.clearInterval(timer);
                } else if (this.isAuthenticated() && document.querySelector('header.MuiAppBar-root .MuiToolbar-root') && this.isModernLayout()) {
                    window.clearInterval(timer);
                    this.init();
                }
            }, 50);
        },

        // The header-shaping part of the settings (tab titles, icons, order,
        // hiding) is kept in this browser's local storage, per user, and used
        // for the first paint on the next load. It never goes into the page
        // the server sends, which anyone can fetch before signing in. The
        // tabs' content is left out and always comes from the server.
        bootKey: 'customTabs.boot.v1',

        bootUserId: function() {
            try {
                return typeof ApiClient.getCurrentUserId === 'function' ? ApiClient.getCurrentUserId() : null;
            } catch (e) {
                return null;
            }
        },

        readBoot: function() {
            try {
                // On a custom tab's own address its content is needed at once
                const tab = /[?&]tab=(\d+)/.exec(window.location.hash || '');
                if (tab && parseInt(tab[1], 10) > 1) {
                    return null;
                }

                const saved = JSON.parse(window.localStorage.getItem(this.bootKey) || 'null');
                const user = this.bootUserId();
                if (saved && user && saved.u === user && Array.isArray(saved.c) && saved.o !== undefined) {
                    return saved;
                }
            } catch (e) {
                // unreadable: load from the server as before
            }
            return null;
        },

        stripContent: function(configs) {
            return (configs || []).map((config) => {
                const copy = Object.assign({}, config);
                delete copy.ContentHtml;
                delete copy.contentHtml;
                return copy;
            });
        },

        writeBoot: function(configs, order) {
            try {
                const user = this.bootUserId();
                if (user) {
                    window.localStorage.setItem(this.bootKey, JSON.stringify({ u: user, c: this.stripContent(configs), o: order }));
                }
            } catch (e) {
                // storage full or blocked: only the faster first paint is lost
            }
        },

        getJson: function(path) {
            return ApiClient.fetch({
                url: ApiClient.getUrl(path),
                type: 'GET',
                dataType: 'json',
                headers: {
                    accept: 'application/json'
                }
            });
        },

        // Jellyfin's header shows the server's name next to the logo, and
        // "Jellyfin" until the server's name has been loaded. The name is
        // remembered in this browser (or taken from the page title the server
        // sent) and put in place the moment the header is drawn, so the
        // header never shows the wrong name first.
        serverNameKey: 'customTabs.serverName.v1',

        // When the site's own CSS draws a logo beside the menu button (narrow
        // windows, where Jellyfin folds the tabs and its own logo into the menu),
        // clicking that logo goes home, like the logo link at wider widths. The
        // logo is a pseudo-element, so there is one click handler on the page that
        // only acts on a click in its area. Nothing runs until a click.
        startLogoHome: function() {
            if (this.logoHomeStarted || !document.head) {
                return;
            }
            this.logoHomeStarted = true;

            const style = document.createElement('style');
            style.id = 'customTabsLogoHome';
            style.textContent = '@media (max-width:899.95px){.MuiAppBar-root>.MuiToolbar-root::before{pointer-events:auto !important;cursor:pointer !important;}}'
                // iPhone and iPad only send a tap as a click to things that look clickable
                + '@media (max-width:899.95px) and (hover:none){.MuiAppBar-root>.MuiToolbar-root{cursor:pointer;}}';
            document.head.appendChild(style);

            document.addEventListener('click', (e) => {
                const toolbar = e.target;
                if (!toolbar || toolbar.nodeType !== 1 || !toolbar.matches('.MuiAppBar-root > .MuiToolbar-root') || window.innerWidth >= 900) {
                    return;
                }
                const pseudo = window.getComputedStyle(toolbar, '::before');
                if (!pseudo.content || pseudo.content === 'none' || pseudo.content === 'normal') {
                    return;
                }
                // the logo sits after the menu button(s)
                let left = toolbar.getBoundingClientRect().left;
                Array.prototype.forEach.call(toolbar.children, (child) => {
                    if (child.matches('button.MuiIconButton-root')) {
                        left = Math.max(left, child.getBoundingClientRect().right);
                    }
                });
                left += parseFloat(pseudo.marginLeft) || 0;
                const width = parseFloat(pseudo.width) || 0;
                if (e.clientX >= left && e.clientX <= left + width) {
                    window.location.hash = '#/home';
                }
            }, true);
        },

        // Phones: the header icons sit a little further apart, but only up to the
        // middle of the screen. Icons that would pass it move into a "More" menu
        // on the right. Each icon stays in the header, out of sight, and its menu
        // row clicks it (as the user-menu icons do), so other plugins' buttons keep
        // working. It runs on load, on resize and when the icon row changes; there
        // is no timer loop. On wider screens every icon stays in the row and "More"
        // only appears when they don't fit beside the tabs. If one icon is left and
        // the tabs still take too much room, the last tabs move into it as well.
        // Icons come and go by being added, or by plugins switching them on
        // (Jellyfin Enhanced marks its row data-ready once its icons may show)
        phoneMoreWatchFor: { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'data-ready', 'class', 'aria-label', 'title'] },

        startPhoneMore: function() {
            if (this.phoneMoreStarted || !document.head) {
                return;
            }
            this.phoneMoreStarted = true;

            const style = document.createElement('style');
            style.id = 'customTabsPhoneMore';
            style.textContent = '@media (max-width:480px){'
                + 'html.customTabsPhone.customTabsPhone .MuiAppBar-root .MuiToolbar-root>.customTabsPhoneGroup,'
                + 'html.customTabsPhone.customTabsPhone .MuiAppBar-root .MuiToolbar-root>.customTabsPhoneGroup :is(div,span){gap:8px !important;}'
                + '}'
                // Some icons animate every change, their size included: not while they
                // are being measured or folded away
                + '.customTabsMeasuring.customTabsMeasuring.customTabsMeasuring *{transition:none !important;}'
                // (:not(#...) matches everything and makes this stronger than custom CSS that
                // sizes every icon, which left the opened one showing behind the profile picture)
                + '.customTabsPhoneHidden:not(#customTabs):not(#customTabs){transition:none !important;position:absolute !important;right:0 !important;top:0 !important;'
                + 'width:1px !important;height:1px !important;min-width:0 !important;min-height:0 !important;margin:0 !important;padding:0 !important;'
                + 'opacity:0 !important;pointer-events:none !important;overflow:hidden !important;}'
                // Jellyfin Enhanced folds its own icons into a second "more" button by
                // its own measurements. With both at work, which icons showed changed
                // from one load to the next. Here its icons stay in the row and its
                // button is out of sight, so the one More menu holds everything.
                // (Its button's display is set inline, so it is made tiny instead.)
                + 'html.customTabsFold.customTabsFold .customTabsPhoneGroup .je-header-overflowed.je-header-overflowed:not(.customTabsPhoneHidden):not(.customTabsInUserMenu){'
                + 'position:relative !important;visibility:visible !important;pointer-events:auto !important;inset-inline-start:auto;top:auto;}'
                + 'html.customTabsFold.customTabsFold .MuiAppBar-root .MuiToolbar-root .customTabsPhoneGroup #je-header-launcher{position:absolute !important;right:0 !important;top:0 !important;'
                + 'width:1px !important;height:1px !important;min-width:0 !important;min-height:0 !important;margin:0 !important;padding:0 !important;'
                + 'opacity:0 !important;visibility:hidden !important;pointer-events:none !important;overflow:hidden !important;}'
                // KefinTweaks pins its desktop menu button to the window's corner, on top of
                // the logo unless the header leaves room for it: see clearMenuButton
                + 'html.customTabsMenuInline .MuiToolbar-root>button[data-kefin-desktop-hamburger]{position:static !important;margin-right:.3rem !important;}'
                // Names stay on one line, so the header shows its real width when it is measured
                + 'html.customTabsFold .MuiAppBar-root .MuiToolbar-root>.MuiStack-root>:is(a,button){white-space:nowrap;flex-shrink:0;}'
                + '.customTabsPhoneMore[hidden]{display:none !important;}'
                + 'html.customTabsSignedOut .MuiAppBar-root [id^="je-native-tab-link"]:not(#customTabs):not(#customTabs){display:none !important;}'
                // KefinTweaks' desktop menu, which lists the libraries,
                + 'html.customTabsSignedOut .MuiAppBar-root [data-kefin-desktop-hamburger]:not(#customTabs):not(#customTabs){display:none !important;}'
                // and tabs other scripts added to the bar; the logo's link stays
                + 'html.customTabsSignedOut .MuiAppBar-root .MuiToolbar-root > .MuiStack-root > a:not([href="#/"]):not(#customTabs):not(#customTabs){display:none !important;}'
                // Jellyfin's own look for icon buttons is on generated class names, so
                // without this the button is a plain white box unless the server's
                // custom CSS or a skin styles it. :where() lets any of those win.
                + ':where(.customTabsPhoneMore){display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;box-sizing:border-box;'
                + 'margin:0;padding:12px;border:0;border-radius:50%;background:transparent;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;}'
                + ':where(.customTabsPhoneMore svg){display:block;width:1.5rem;height:1.5rem;fill:currentColor;}'
                + '#customTabsPhoneMoreMenu{position:fixed;z-index:1500;right:8px;min-width:12rem;max-width:calc(100vw - 16px);padding:.35rem;box-sizing:border-box;overflow-y:auto;overscroll-behavior:contain;'
                + 'border-radius:1rem;border:1px solid rgba(255,255,255,.1);color:#fff;'
                + 'background:color-mix(in srgb,var(--theme-background-colour,#101010) 94%,transparent);'
                + 'backdrop-filter:blur(16px) saturate(1.3);-webkit-backdrop-filter:blur(16px) saturate(1.3);box-shadow:0 12px 32px -8px rgba(0,0,0,.7);}'
                + '#customTabsPhoneMoreMenu button{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:.8rem;width:100%;'
                + 'padding:.7rem .9rem;border-radius:.75rem;font-size:15px;cursor:pointer;-webkit-tap-highlight-color:transparent;}'
                + '#customTabsPhoneMoreMenu button:active,#customTabsPhoneMoreMenu button:focus-visible,#customTabsPhoneMoreMenu button[aria-current]{background:rgba(255,255,255,.12);}'
                + '#customTabsPhoneMoreMenu svg,#customTabsPhoneMoreMenu .material-icons{width:1.4rem;height:1.4rem;font-size:1.4rem;flex:0 0 auto;}';
            document.head.appendChild(style);

            const run = () => {
                window.clearTimeout(this.phoneMoreTimer);
                this.phoneMoreTimer = window.setTimeout(() => this.layoutPhoneMore(), 200);
            };
            this.phoneMoreRun = run;
            window.addEventListener('resize', run);
            window.addEventListener('orientationchange', run);
            // One listener for the page, so a copy of the button made by another script still works
            document.addEventListener('click', (e) => {
                const button = e.target && e.target.closest && e.target.closest('.customTabsPhoneMore');
                if (button) {
                    e.preventDefault();
                    e.stopPropagation();
                    this.togglePhoneMore(button);
                }
            }, true);
            // The toolbar appears after the page starts; once it does, watch only it
            const watch = () => {
                const toolbar = document.querySelector('.MuiAppBar-root > .MuiToolbar-root');
                if (!toolbar || this.phoneMoreWatched === toolbar) {
                    return !!toolbar;
                }
                this.phoneMoreWatched = toolbar;
                if (this.phoneMoreObserver) {
                    this.phoneMoreObserver.disconnect();
                }
                this.phoneMoreObserver = new MutationObserver((changes) => {
                    // Jellyfin rewrites a button's classes when its page opens (Search, for
                    // one), which brought folded, hidden and moved icons back into the row.
                    // Other class changes are of no interest here
                    const lost = (change) => {
                        const el = change.target;
                        const own = ((this.iconClasses && this.iconClasses.get(el)) || [])
                            .filter((name) => !el.classList.contains(name));
                        // Even an add that changes nothing counts as a change, and would loop
                        if (own.length) {
                            el.classList.add(...own);
                        }
                        // A replaced icon coming back changes no widths
                        if (own.length === 1 && own[0] === 'customTabsIconReplaced') {
                            return false;
                        }
                        return own.length > 0 || ((this.phoneMoreHidden || []).indexOf(el) !== -1
                            && !el.classList.contains('customTabsPhoneHidden'));
                    };
                    if (changes.filter((change) => change.attributeName === 'class').map(lost).some(Boolean)) {
                        this.layoutPhoneMore();
                    } else if (changes.some((change) => ['class', 'aria-label', 'title'].indexOf(change.attributeName) === -1)) {
                        run();
                    }
                    // A renamed icon was given a name again
                    if (changes.some((change) => (change.attributeName === 'aria-label' || change.attributeName === 'title')
                        && change.target.hasAttribute('data-ct-named')
                        && change.target.getAttribute(change.attributeName) !== change.target.getAttribute('data-ct-named'))) {
                        this.scheduleModernSync();
                    }
                });
                this.phoneMoreObserver.observe(toolbar, this.phoneMoreWatchFor);
                run();
                return true;
            };
            // Leaving the dashboard draws a new toolbar; see followToolbar
            this.phoneMoreWatch = watch;
            if (!watch()) {
                const finder = new MutationObserver(() => {
                    if (watch()) {
                        finder.disconnect();
                    }
                });
                finder.observe(document.body || document.documentElement, { childList: true, subtree: true });
            }
        },

        // Jellyfin (React) keeps its own list of the header's elements. If another
        // script has moved or removed one, React's next change beside it, such as
        // when the window is resized and tabs come and go, fails with an error and
        // the whole page goes blank. Those calls are completed here instead of
        // failing. Only calls that were certain to fail are touched, and only for
        // elements React made, so with nothing out of place this does nothing.
        startDomGuard: function() {
            const proto = window.Node && window.Node.prototype;
            if (this.domGuardStarted || !proto) {
                return;
            }
            this.domGuardStarted = true;

            const fromReact = (node) => !!node && Object.keys(node).some((key) => key.indexOf('__react') === 0);
            const report = (what) => {
                if (!this.domGuardReported) {
                    this.domGuardReported = true;
                    console.warn(`CustomTabs: kept the page from going blank (${what} of an element another script had moved)`);
                }
            };

            const removeChild = proto.removeChild;
            proto.removeChild = function(child) {
                if (child && child.parentNode !== this && child.nodeType && fromReact(child) && fromReact(this)) {
                    report('removal');
                    if (child.parentNode) {
                        removeChild.call(child.parentNode, child);
                    }
                    return child;
                }
                return removeChild.apply(this, arguments);
            };

            const insertBefore = proto.insertBefore;
            proto.insertBefore = function(node, reference) {
                if (reference && reference.parentNode !== this && reference.nodeType && fromReact(node) && fromReact(this)) {
                    report('adding in front');
                    // Wrapped by another script: in front of the wrapper. Gone: at the end
                    let place = reference;
                    while (place && place.parentNode !== this) {
                        place = place.parentNode;
                    }
                    return insertBefore.call(this, node, place && !node.contains(place) ? place : null);
                }
                return insertBefore.apply(this, arguments);
            };
        },

        // Signed out, the header must not keep icons that need an account. The saved
        // icon order takes Jellyfin Enhanced's icons out of their group, and it then
        // doesn't clear them away on sign-out. They are only hidden: it uses the same
        // ones again after the next sign-in
        updateSignedOut: function() {
            const signInPage = /^#?\/?(login|selectserver|addserver|forgotpassword|wizard|startup)/i.test(window.location.hash);
            document.documentElement.classList.toggle('customTabsSignedOut', signInPage);
            if (signInPage && !this.hasSavedSignIn()) {
                this.forgetSettings();
            }
        },

        // Whether this browser still holds a sign-in. While a page starts, the
        // user isn't known yet although there is one, so this looks at what
        // Jellyfin saved.
        hasSavedSignIn: function() {
            if (this.isAuthenticated()) {
                return true;
            }
            try {
                const saved = JSON.parse(window.localStorage.getItem('jellyfin_credentials') || 'null');
                return ((saved && saved.Servers) || []).some((server) => !!server.AccessToken);
            } catch (e) {
                return false;
            }
        },

        // Signed out: nothing about the tabs, icons or user menu stays behind in
        // this browser or in the page. The next sign-in loads it from the server.
        forgetSettings: function() {
            try {
                [this.bootKey, this.revealIconsKey, this.revealIconsKey + '.miss', this.headerIconsStorageKey, 'customTabs.userMenu', 'customTabs.leftMenu']
                    .forEach((key) => window.localStorage.removeItem(key));
            } catch (e) {
                // storage blocked: nothing was saved either
            }
            if (!this.configs && !this.configPromise) {
                return;
            }
            this.stopModernObserver();
            this.removeInjectedTabs();
            document.querySelectorAll('.customTabsUserMenuTab').forEach((el) => {
                if (el.__ctUserMenuTab !== undefined) {
                    el.remove();
                }
            });
            this.configs = null;
            this.configPromise = null;
            this.applyTabOrder({});
            this.ensureLeftMenus();
        },

        resetPhoneMore: function() {
            document.documentElement.classList.remove('customTabsPhone', 'customTabsFold');
            document.querySelectorAll('.customTabsPhoneHidden').forEach((el) => el.classList.remove('customTabsPhoneHidden'));
            document.querySelectorAll('.customTabsPhoneGroup').forEach((el) => el.classList.remove('customTabsPhoneGroup'));
            const more = document.querySelector('.customTabsPhoneMore');
            if (more) {
                more.hidden = true;
            }
            this.closePhoneMore();
        },

        // The group of header icons beside the profile picture, and the icons in it
        phoneIconItems: function(group) {
            const selector = 'button, a[href], [role="button"]';
            return Array.from(group.querySelectorAll(selector)).filter((el) => {
                if (el.classList.contains('customTabsPhoneMore') || el.closest('#customTabsPhoneMoreMenu')) {
                    return false;
                }
                const outer = el.parentElement && el.parentElement.closest(selector);
                return !(outer && group.contains(outer)) && el.offsetWidth > 4;
            });
        },

        layoutPhoneMore: function() {
            this.updateAdminFlag();
            const toolbar = document.querySelector('.MuiAppBar-root > .MuiToolbar-root');
            const phone = toolbar && window.innerWidth <= 480 && !toolbar.querySelector(':scope > .MuiStack-root');
            // The dashboard's own header has few icons and is left alone
            const groups = toolbar ? Array.from(toolbar.children).filter((c) => c.tagName === 'DIV'
                && !c.matches('.MuiStack-root') && !c.querySelector('.MuiAvatar-root, .kefinTweaks-breadcrumbs')
                && c.querySelector('button, a[href]')) : [];
            const group = toolbar && toolbar.querySelector('.MuiAvatar-root')
                ? groups.find((c) => c.classList.contains('customTabsIconGroup')) || groups[0] : null;
            if (!group) {
                this.resetPhoneMore();
                return;
            }
            // Our own changes below must not trigger another layout
            if (this.phoneMoreObserver) {
                this.phoneMoreObserver.disconnect();
            }
            const root = document.documentElement;
            root.classList.toggle('customTabsPhone', phone);
            root.classList.add('customTabsFold');
            this.clearMenuButton(toolbar);
            group.classList.add('customTabsPhoneGroup');
            toolbar.classList.add('customTabsMeasuring');
            toolbar.querySelectorAll('.customTabsPhoneHidden').forEach((el) => el.classList.remove('customTabsPhoneHidden'));

            // Another script can copy header buttons, copies of this one included: keep one
            const existing = Array.from(toolbar.querySelectorAll('.customTabsPhoneMore'));
            existing.slice(1).forEach((extra) => extra.remove());
            let more = existing[0] && group.contains(existing[0]) ? existing[0] : null;
            if (existing[0] && !more) {
                existing[0].remove();
            }
            if (!more) {
                more = document.createElement('button');
                more.type = 'button';
                more.className = 'MuiButtonBase-root MuiIconButton-root MuiIconButton-sizeMedium customTabsPhoneMore';
                more.setAttribute('aria-label', 'More');
                more.setAttribute('aria-haspopup', 'true');
                more.innerHTML = '<svg class="MuiSvgIcon-root MuiSvgIcon-fontSizeMedium" focusable="false" aria-hidden="true" viewBox="0 0 24 24">'
                    + '<path fill="currentColor" d="M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"></path></svg>';
                group.insertBefore(more, group.firstChild);
            }
            more.hidden = false;
            const moreWidth = more.offsetWidth;
            more.hidden = true;

            const items = this.phoneIconItems(group);
            const before = this.phoneMoreHidden || [];
            const keep = phone ? this.phoneIconsToKeep(group, items, more, moreWidth) : this.wideIconsToKeep(toolbar, group, items, more);
            if (items.length - keep > 0) {
                const hidden = items.slice(0, items.length - keep);
                hidden.forEach((el) => el.classList.add('customTabsPhoneHidden'));
                more.hidden = false;
                this.phoneMoreHidden = hidden;
                // right before the first icon that stays
                let anchor = items[hidden.length];
                while (anchor && anchor.parentElement !== group) {
                    anchor = anchor.parentElement;
                }
                if (anchor && more.nextElementSibling !== anchor) {
                    group.insertBefore(more, anchor);
                }
            } else {
                this.phoneMoreHidden = [];
            }
            this.foldedTabs = phone ? [] : this.foldTabs(toolbar, group, items, more);
            this.phoneMoreHidden = this.foldedTabs.concat(this.phoneMoreHidden);
            // An open menu lists what was folded before: close it if some of that is back in the row
            if (!this.phoneMoreHidden.length || before.some((el) => el.isConnected && this.phoneMoreHidden.indexOf(el) === -1)) {
                this.closePhoneMore();
            }

            // Reading a size applies the changes before animations are allowed again
            void group.offsetWidth;
            toolbar.classList.remove('customTabsMeasuring');

            if (this.phoneMoreObserver && this.phoneMoreWatched) {
                this.phoneMoreObserver.observe(this.phoneMoreWatched, this.phoneMoreWatchFor);
            }
            // The last icon always stays in the row
            this.watchPhoneSizes([group].concat(items.slice(-1)));
        },

        // How many icons stay in the row on a phone, counted from the right
        phoneIconsToKeep: function(group, items, more, moreWidth) {
            const gap = 8;
            // Icons differ in size (plugins and skins each set their own), so add up the
            // real widths from the right instead of taking one icon's width for all
            const widths = items.map((el) => el.offsetWidth);
            // With every icon showing, a full row pushes the profile picture sideways, so
            // the row's end is only where it belongs once the icons are out of the way
            items.forEach((el) => el.classList.add('customTabsPhoneHidden'));
            more.hidden = false;
            // Room between the middle of the screen and the profile picture (a button has
            // space around its icon, so a little more than the middle is allowed)
            const room = group.getBoundingClientRect().right - window.innerWidth / 2 + 20;
            more.hidden = true;
            items.forEach((el) => el.classList.remove('customTabsPhoneHidden'));
            if (widths.reduce((sum, w) => sum + w + gap, -gap) <= room) {
                return items.length;
            }
            let used = moreWidth;
            let keep = 0;
            while (keep < items.length && used + gap + widths[items.length - 1 - keep] <= room) {
                used += gap + widths[items.length - 1 - keep];
                keep++;
            }
            // Always leave one icon beside the More button
            return Math.max(keep, 1);
        },

        // The same on wider screens: as many as fit between the tabs and the profile picture
        wideIconsToKeep: function(toolbar, group, items, more) {
            if (!items.length || this.wideHeaderFits(toolbar, group, items, more)) {
                return items.length;
            }
            more.hidden = false;
            let keep = items.length;
            while (keep > 1) {
                items[items.length - keep].classList.add('customTabsPhoneHidden');
                keep--;
                if (this.wideHeaderFits(toolbar, group, items, more)) {
                    break;
                }
            }
            more.hidden = true;
            items.forEach((el) => el.classList.remove('customTabsPhoneHidden'));
            return keep;
        },

        // Whether tabs, icons and profile picture sit on one row without running
        // into each other
        wideHeaderFits: function(toolbar, group, items, more) {
            const left = Math.max(0, ...Array.from(toolbar.querySelectorAll(':scope > button, :scope > a, :scope > .MuiStack-root > *'))
                .filter((el) => el.offsetWidth > 4 && !el.querySelector('.MuiAvatar-root'))
                .map((el) => el.getBoundingClientRect().right));
            // On pages with breadcrumbs the header may wrap: icons that don't fit
            // drop to a second row instead of running over the tabs
            const leadItem = toolbar.querySelector(':scope > .MuiStack-root, :scope > button');
            const sameRow = (a, b) => a.top < b.bottom && a.bottom > b.top;
            const lead = leadItem && leadItem.offsetWidth ? leadItem.getBoundingClientRect() : null;
            const row = toolbar.getBoundingClientRect();
            const last = toolbar.querySelector('.MuiAvatar-root').getBoundingClientRect();
            if (last.right > row.right + 1 || (lead && !sameRow(lead, last))) {
                return false;
            }
            // The More button can still be where the last layout put it, with icons on
            // both sides, so the leftmost of all that show counts
            const shown = items.filter((el) => !el.classList.contains('customTabsPhoneHidden')).concat(more.hidden ? [] : [more]);
            const box = group.getBoundingClientRect();
            // Some skins put the profile picture on the left: then the row's end is the limit
            const end = last.left >= box.left ? last.left : row.right;
            if (!shown.length) {
                return left <= end + 1;
            }
            const start = Math.min(...shown.map((el) => el.getBoundingClientRect().left));
            return (!lead || sameRow(lead, box)) && start >= left - 1 && start >= box.left - 1 && group.scrollWidth <= group.clientWidth + 1
                && (!items.length || items[items.length - 1].getBoundingClientRect().right <= end + 2);
        },

        // Folds the last tabs of the bar into the More menu for as long as the
        // header is too full even with a single icon left. The logo and Jellyfin's
        // own More button stay. If no tab makes a difference (a skin that gives the
        // tabs a row of their own, for one), all of them stay.
        foldTabs: function(toolbar, group, items, more) {
            const stack = toolbar.querySelector(':scope > .MuiStack-root');
            if (!stack || this.wideHeaderFits(toolbar, group, items, more)) {
                return [];
            }
            const tabs = Array.from(stack.children)
                .filter((el) => el.offsetWidth > 4 && !this.isHeaderLogo(el) && el.getAttribute('aria-controls') !== 'user-view-overflow-menu')
                .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
            const wasHidden = more.hidden;
            more.hidden = false;
            const folded = [];
            while (tabs.length) {
                const tab = tabs.pop();
                tab.classList.add('customTabsPhoneHidden');
                folded.unshift(tab);
                if (this.wideHeaderFits(toolbar, group, items, more)) {
                    return folded;
                }
            }
            folded.forEach((el) => el.classList.remove('customTabsPhoneHidden'));
            more.hidden = wasHidden;
            return [];
        },

        clearMenuButton: function(toolbar) {
            const button = toolbar.querySelector(':scope > button[data-kefin-desktop-hamburger]');
            const next = toolbar.querySelector(':scope > .MuiStack-root > *');
            if (!button || !next || !button.offsetWidth || !next.offsetWidth) {
                return;
            }
            const a = button.getBoundingClientRect();
            const b = next.getBoundingClientRect();
            // The space kept free for this very button (startHeaderFade) doesn't
            // count, or the logo would move once that space is given back
            const kept = parseFloat(next.parentElement.style.marginLeft) || 0;
            if (a.right > b.left - kept + 2 && a.left < b.right - kept && a.bottom > b.top && a.top < b.bottom) {
                document.documentElement.classList.add('customTabsMenuInline');
            }
        },

        // A skin or custom CSS that loads late, or is switched while the page is open,
        // changes the icons' size without changing the row's elements: fit again then.
        // The layout gives the same result for the same sizes, so this settles at once.
        watchPhoneSizes: function(elements) {
            if (typeof ResizeObserver === 'undefined') {
                return;
            }
            const old = this.phoneMoreSized || [];
            if (old.length === elements.length && old.every((el, i) => el === elements[i])) {
                return;
            }
            if (this.phoneMoreSizes) {
                this.phoneMoreSizes.disconnect();
            }
            this.phoneMoreSizes = new ResizeObserver(() => this.phoneMoreRun());
            elements.forEach((el) => this.phoneMoreSizes.observe(el));
            this.phoneMoreSized = elements;
        },

        closePhoneMore: function() {
            const menu = document.getElementById('customTabsPhoneMoreMenu');
            if (menu) {
                menu.remove();
            }
            const more = document.querySelector('.customTabsPhoneMore');
            if (more) {
                more.setAttribute('aria-expanded', 'false');
            }
            if (this.phoneMoreDismiss) {
                document.removeEventListener('click', this.phoneMoreDismiss, true);
                document.removeEventListener('keydown', this.phoneMoreDismiss, true);
                window.removeEventListener('hashchange', this.phoneMoreDismiss);
                this.phoneMoreDismiss = null;
            }
        },

        togglePhoneMore: function(more) {
            if (document.getElementById('customTabsPhoneMoreMenu')) {
                this.closePhoneMore();
                return;
            }
            const entries = (this.phoneMoreHidden || []).map((button) => {
                const isTab = (this.foldedTabs || []).indexOf(button) !== -1;
                const name = isTab ? this.foldedTabName(button) : '';
                return { button, isTab, label: name || this.nativeButtonLabel(button) || '' };
            });
            if (!entries.length) {
                return;
            }
            const menu = document.createElement('div');
            menu.id = 'customTabsPhoneMoreMenu';
            menu.setAttribute('role', 'menu');
            const rect = more.getBoundingClientRect();
            menu.style.top = (rect.bottom + 6) + 'px';
            // A phone held sideways is lower than a long list: it scrolls
            menu.style.maxHeight = `calc(100vh - ${Math.round(rect.bottom + 14)}px)`;

            entries.forEach((entry) => {
                const row = document.createElement('button');
                row.type = 'button';
                row.setAttribute('role', 'menuitem');
                const icon = this.headerIconCopy(entry.button);
                if (icon) {
                    row.appendChild(icon);
                }
                const shown = (!entry.isTab && this.headerIconTitle(entry.button)) || entry.label || 'Open';
                const text = document.createElement('span');
                text.textContent = shown.charAt(0).toUpperCase() + shown.slice(1);
                row.appendChild(text);
                if (entry.isTab && entry.button.matches('.customTabsActiveTab, .MuiButton-colorPrimary, [aria-current="page"]')) {
                    row.setAttribute('aria-current', 'page');
                }
                row.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    this.closePhoneMore();
                    if (entry.isTab) {
                        const tab = entry.button.isConnected ? entry.button
                            : (this.foldedTabs || []).find((el) => this.foldedTabName(el) === entry.label);
                        const link = tab && (tab.matches('button, a') ? tab : tab.querySelector('button, a'));
                        if (link) {
                            link.click();
                        }
                        return;
                    }
                    // Find it again: plugins may have re-rendered the button
                    const group = more.parentElement;
                    const target = (group && this.phoneIconItems2(group).find((b) => (this.nativeButtonLabel(b) || '') === entry.label)) || entry.button;
                    const clickable = target.matches('button, a, [role="button"]') ? target
                        : target.querySelector('button, a, [role="button"]') || target;
                    window.setTimeout(() => {
                        // Popups open beside the clicked button: put it where the More button is
                        this.placeOverAvatar(clickable, more);
                        clickable.click();
                        window.setTimeout(() => this.releasePlacement(clickable), 400);
                    }, 50);
                });
                menu.appendChild(row);
            });
            document.body.appendChild(menu);
            if (window.innerWidth > 480) {
                // Under the button, but never past the window's edges
                menu.style.right = Math.max(8, Math.min(window.innerWidth - rect.right, window.innerWidth - menu.offsetWidth - 8)) + 'px';
            }
            more.setAttribute('aria-expanded', 'true');

            this.phoneMoreDismiss = (e) => {
                if (e.type === 'keydown' && e.key !== 'Escape') {
                    return;
                }
                if (e.type === 'click' && (menu.contains(e.target) || (e.target.closest && e.target.closest('.customTabsPhoneMore')))) {
                    return;
                }
                this.closePhoneMore();
            };
            document.addEventListener('click', this.phoneMoreDismiss, true);
            document.addEventListener('keydown', this.phoneMoreDismiss, true);
            window.addEventListener('hashchange', this.phoneMoreDismiss);
        },

        // The name a folded tab has in the More menu: its text, without the icon
        // font's glyph names, or its tooltip when only its icon shows
        foldedTabName: function(tab) {
            const copy = tab.cloneNode(true);
            copy.querySelectorAll('.material-icons, [class*="material-symbols"], [aria-hidden="true"]').forEach((el) => el.remove());
            return copy.textContent.trim() || tab.getAttribute('title') || tab.getAttribute('aria-label') || '';
        },

        // All the group's icon controls, hidden ones included
        phoneIconItems2: function(group) {
            const selector = 'button, a[href], [role="button"]';
            return Array.from(group.querySelectorAll(selector)).filter((el) => {
                const outer = el.parentElement && el.parentElement.closest(selector);
                return !el.classList.contains('customTabsPhoneMore') && !(outer && group.contains(outer));
            });
        },

        // Wide windows: Jellyfin shows a fixed number of library tabs (3, 5 or 8
        // by window width) and puts the rest in its "More" menu, even when the
        // header has plenty of room. Here the tabs from that menu are copied into
        // the tab bar for as long as they fit before the middle of the window;
        // their menu rows are hidden, and "More" goes away if nothing is left.
        // The copies are plain links (the menu rows' own addresses); nothing of
        // Jellyfin's is moved. Runs on load, resize, navigation and when the
        // header changes; there is no timer loop. KefinTweaks skins are left alone.
        startLeftMore: function() {
            if (this.leftMoreStarted || !document.head) {
                return;
            }
            this.leftMoreStarted = true;

            const style = document.createElement('style');
            style.id = 'customTabsLeftMore';
            style.textContent = '.customTabsPromotedRow,.customTabsMoreGone{display:none !important;}'
                + '.customTabsMoreWait [aria-controls="user-view-overflow-menu"]{visibility:hidden !important;}';
            document.head.appendChild(style);

            const run = () => {
                window.clearTimeout(this.leftMoreTimer);
                this.leftMoreTimer = window.setTimeout(() => this.layoutLeftMore(), 60);
            };
            this.scheduleLeftMore = run;
            window.addEventListener('resize', run);
            window.addEventListener('hashchange', run);
            const watch = () => {
                const toolbar = document.querySelector('.MuiAppBar-root > .MuiToolbar-root');
                if (!toolbar || this.leftMoreWatched === toolbar) {
                    return !!toolbar;
                }
                this.leftMoreWatched = toolbar;
                this.holdLeftMore();
                if (this.leftMoreObserver) {
                    this.leftMoreObserver.disconnect();
                }
                this.leftMoreObserver = new MutationObserver(run);
                this.leftMoreObserver.observe(toolbar, { childList: true, subtree: true });
                run();
                return true;
            };
            // Leaving the dashboard draws a new toolbar; see followToolbar
            this.leftMoreWatch = watch;
            if (!watch()) {
                const finder = new MutationObserver(() => {
                    if (watch()) {
                        finder.disconnect();
                    }
                });
                finder.observe(document.body || document.documentElement, { childList: true, subtree: true });
            }
        },

        // Lets the site's own CSS tell administrators from other users:
        // <html data-ct-admin> is set while the signed-in user is an administrator.
        // Asked once per signed-in user.
        updateAdminFlag: function() {
            const root = document.documentElement;
            const id = this.bootUserId();
            if (!id) {
                root.removeAttribute('data-ct-admin');
                this.adminFlagFor = null;
                return;
            }
            if (id === this.adminFlagFor || typeof ApiClient.getCurrentUser !== 'function') {
                return;
            }
            this.adminFlagFor = id;
            ApiClient.getCurrentUser().then((user) => {
                if (this.adminFlagFor !== id) {
                    return;
                }
                if (user && user.Policy && user.Policy.IsAdministrator) {
                    root.setAttribute('data-ct-admin', '');
                } else {
                    root.removeAttribute('data-ct-admin');
                }
            }).catch(() => {
                this.adminFlagFor = null;
            });
        },

        // The dashboard has a toolbar of its own, so coming back from it gives a
        // new one. Both More layouts have to move to that one, or it keeps
        // Jellyfin's own More button even with room for every tab.
        followToolbar: function() {
            this.fadeNewToolbar();
            if (this.phoneMoreWatch) {
                this.phoneMoreWatch();
            }
            if (this.leftMoreWatch) {
                this.leftMoreWatch();
            }
        },

        // Keeps the More button of a new toolbar out of sight until its tabs
        // have been laid out, so it doesn't show for a moment and go again
        holdLeftMore: function() {
            document.documentElement.classList.add('customTabsMoreWait');
            window.clearTimeout(this.leftMoreHold);
            this.leftMoreHold = window.setTimeout(() => this.releaseLeftMore(), 2000);
        },

        releaseLeftMore: function() {
            window.clearTimeout(this.leftMoreHold);
            document.documentElement.classList.remove('customTabsMoreWait');
        },

        resetLeftMore: function() {
            document.querySelectorAll('.customTabsPromoted').forEach((el) => el.remove());
            document.querySelectorAll('.customTabsPromotedRow').forEach((el) => el.classList.remove('customTabsPromotedRow'));
            document.querySelectorAll('.customTabsMoreGone').forEach((el) => el.classList.remove('customTabsMoreGone'));
        },

        // A tab for the bar made from a row of the More menu
        buildPromotedTab: function(template, row, label) {
            const clone = template.cloneNode(true);
            // The copied tab's name and state aren't this one's
            delete clone.dataset.ctLabel;
            delete clone.dataset.ctTitled;
            ['title', 'aria-label'].forEach((name) => clone.removeAttribute(name));
            [clone].concat(Array.from(clone.querySelectorAll('.customTabsHidden, .customTabsIconOnly')))
                .forEach((el) => el.classList.remove('customTabsHidden', 'customTabsIconOnly'));
            clone.removeAttribute('id');
            clone.removeAttribute('aria-current');
            clone.removeAttribute('tabindex');
            clone.classList.add('customTabsPromoted');
            clone.classList.remove('customTabsActiveTab', 'Mui-focusVisible');
            clone.setAttribute('href', row.getAttribute('href') || '#');
            if (row.getAttribute('target')) {
                clone.setAttribute('target', row.getAttribute('target'));
                clone.setAttribute('rel', row.getAttribute('rel') || 'noopener noreferrer');
            } else {
                clone.removeAttribute('target');
                clone.removeAttribute('rel');
            }
            this.markPromotedTab(clone, row);

            const iconBox = clone.querySelector('.MuiButton-startIcon');
            const rowIcon = row.querySelector('.MuiListItemIcon-root');
            if (iconBox) {
                iconBox.replaceChildren(...(rowIcon ? Array.from(rowIcon.childNodes).map((n) => n.cloneNode(true)) : []));
            }
            const text = Array.from(clone.childNodes).find((n) => n.nodeType === 3 && n.textContent.trim());
            if (text) {
                text.textContent = label;
            } else {
                iconBox.after(document.createTextNode(label));
            }
            return clone;
        },

        markPromotedTab: function(clone, row) {
            const selected = row.classList.contains('Mui-selected');
            clone.classList.toggle('MuiButton-colorPrimary', selected);
            clone.classList.toggle('MuiButton-colorInherit', !selected);
        },

        promotedWidths: {},

        layoutLeftMore: function() {
            this.updateAdminFlag();
            // Our own changes below must not start another layout
            if (this.leftMoreObserver) {
                this.leftMoreObserver.disconnect();
            }
            // Tabs folded into the More menu count here as if they were in the bar,
            // or their room would be given to tabs that then have to be folded too
            const folded = (this.foldedTabs || []).filter((el) => el.classList.contains('customTabsPhoneHidden'));
            folded.forEach((el) => el.classList.remove('customTabsPhoneHidden'));
            try {
                const toolbar = document.querySelector('.MuiAppBar-root > .MuiToolbar-root');
                const stack = toolbar && toolbar.querySelector(':scope > .MuiStack-root');
                const more = toolbar && toolbar.querySelector('[aria-controls="user-view-overflow-menu"]');
                const menu = document.getElementById('user-view-overflow-menu');
                const rows = menu ? Array.from(menu.querySelectorAll('a[role="menuitem"]')) : [];
                const template = stack && Array.from(stack.querySelectorAll('a.MuiButton-root:not(.customTabsPromoted)'))
                    .find((el) => el.querySelector('.MuiButton-startIcon'));
                if (stack && more) {
                    this.releaseLeftMore();
                }
                if (!stack || !more || !rows.length || !template || window.innerWidth < 900
                    || document.documentElement.hasAttribute('data-kt-skinned') || more.style.display === 'none') {
                    this.resetLeftMore();
                    return;
                }

                // Tabs already brought into the bar stay as they are: taking
                // them out and adding them again on every change in the header
                // made them blink
                const present = new Map();
                stack.querySelectorAll('.customTabsPromoted').forEach((el) => {
                    if (present.has(el.dataset.ctFrom)) {
                        el.remove();
                    } else {
                        present.set(el.dataset.ctFrom, el);
                    }
                });
                const limit = window.innerWidth / 2;
                const rightEdge = () => Math.max(0, ...Array.from(stack.children)
                    .map((el) => (el.offsetWidth && el !== more ? el.getBoundingClientRect().right : 0)));
                const fits = () => rightEdge() <= limit;
                // Hides, renames and orders the new tab before it is painted
                const settle = () => {
                    if (this.configs) {
                        this.arrangeTabs(stack, '[id^="customTabButton_"]');
                    }
                };
                const wanted = new Set();
                let full = false;
                rows.forEach((row) => {
                    const label = ((row.querySelector('.MuiListItemText-root') || row).textContent || '').trim();
                    // Tabs switched off on the settings page stay off here too
                    let inBar = (this.hiddenTabs || []).indexOf(`stock:${this.normaliseLabel(label)}`) !== -1;
                    if (!inBar && !full) {
                        const from = `${row.getAttribute('href') || '#'}|${label}`;
                        let tab = present.get(from);
                        // One that was too wide before isn't built again just to
                        // find that out, unless there is more room now
                        const width = this.promotedWidths[from];
                        if (!tab && width && !present.size && rightEdge() + width > limit) {
                            full = true;
                            row.classList.remove('customTabsPromotedRow');
                            return;
                        }
                        if (tab) {
                            this.markPromotedTab(tab, row);
                        } else {
                            tab = this.buildPromotedTab(template, row, label);
                            tab.dataset.ctFrom = from;
                            stack.appendChild(tab);
                            settle();
                        }
                        present.delete(from);
                        if (fits()) {
                            wanted.add(tab);
                            inBar = true;
                        } else {
                            // Tabs further on that are still in the bar from
                            // before may be what takes the room, so they go first
                            stack.querySelectorAll('.customTabsPromoted').forEach((el) => {
                                if (el !== tab && !wanted.has(el)) {
                                    el.remove();
                                }
                            });
                            present.clear();
                            if (fits()) {
                                wanted.add(tab);
                                inBar = true;
                            } else {
                                this.promotedWidths[from] = tab.offsetWidth;
                                tab.remove();
                                full = true;
                            }
                        }
                    }
                    row.classList.toggle('customTabsPromotedRow', inBar);
                });
                stack.querySelectorAll('.customTabsPromoted').forEach((el) => {
                    if (!wanted.has(el)) {
                        el.remove();
                    }
                });
                more.classList.toggle('customTabsMoreGone', !full);
            } finally {
                folded.forEach((el) => el.classList.add('customTabsPhoneHidden'));
                if (this.leftMoreObserver && this.leftMoreWatched) {
                    this.leftMoreObserver.observe(this.leftMoreWatched, { childList: true, subtree: true });
                }
            }
        },

        startServerName: function() {
            if (this.serverNameStarted) {
                return;
            }
            this.serverNameStarted = true;

            let known = '';
            try {
                known = window.localStorage.getItem(this.serverNameKey) || '';
            } catch (e) {
                known = '';
            }
            if (!known && document.title && document.title !== 'Jellyfin') {
                known = document.title;
            }
            this.knownServerName = known;

            const place = () => {
                const link = document.querySelector('.MuiAppBar-root .MuiToolbar-root a[href="#/"]');
                const wanted = this.knownServerName;
                if (!link || !wanted) {
                    return;
                }
                const node = Array.from(link.childNodes).find((n) => n.nodeType === 3 && n.nodeValue.trim() !== '');
                if (node && node.nodeValue !== wanted) {
                    node.nodeValue = wanted;
                }
            };

            const observer = new MutationObserver(place);
            observer.observe(document.body, { childList: true, subtree: true, characterData: true });
            window.setTimeout(() => observer.disconnect(), 30000);
            place();

            // The real name, once Jellyfin knows it: remember it and fix the
            // header if it still shows something else
            const load = () => {
                if (typeof ApiClient === 'undefined' || typeof ApiClient.getPublicSystemInfo !== 'function') {
                    window.setTimeout(load, 300);
                    return;
                }
                ApiClient.getPublicSystemInfo().then((info) => {
                    const name = info && (info.ServerName || info.serverName);
                    if (name) {
                        this.knownServerName = name;
                        this.serverNameLoaded = true;
                        try {
                            window.localStorage.setItem(this.serverNameKey, name);
                        } catch (e) {
                            // only the faster first paint is lost
                        }
                        place();
                    }
                }).catch(() => {});
            };
            load();
        },

        revealIconsKey: 'customTabs.revealIcons.v1',

        // The names of the icons on the right of the header and the addresses of
        // the tabs on the left, ours left out (those come from the saved
        // settings), as they are now
        headerIconLabelsNow: function() {
            const toolbar = document.querySelector('.MuiAppBar-root > .MuiToolbar-root');
            if (!toolbar) {
                return [];
            }
            const labels = [];
            toolbar.querySelectorAll(':scope > :not(.MuiStack-root) :is(button, a[href], [role="button"])').forEach((el) => {
                if (!el.getClientRects().length || this.ourHeaderButtonIn(el) || el.closest('.customTabsInUserMenu')
                    || el.classList.contains('customTabsPhoneMore') || el.classList.contains('customTabsPhoneHidden')
                    || el.querySelector('.MuiAvatar-root') || el.closest('.customTabsPinnedRight')) {
                    return;
                }
                const label = this.nativeButtonLabel(el);
                if (label && labels.indexOf(label) === -1) {
                    labels.push(label);
                }
            });
            toolbar.querySelectorAll(':scope > .MuiStack-root a[href]').forEach((el) => {
                const href = el.getAttribute('href');
                if ((el.id || '').indexOf('customTab') !== 0 && href !== '#/' && labels.indexOf(href) === -1) {
                    labels.push(href);
                }
            });
            return labels;
        },

        // The icons that were there at each of the last two reveals. What the
        // header waits for is what was there both times, so an icon that only
        // sometimes exists (SyncPlay with no group, say) is not waited for.
        expectedHeaderIcons: function() {
            try {
                const saved = JSON.parse(window.localStorage.getItem(this.revealIconsKey) || 'null');
                if (Array.isArray(saved) && saved.length) {
                    const first = saved[0] || [];
                    return saved.length > 1 ? first.filter((label) => (saved[1] || []).indexOf(label) !== -1) : first;
                }
            } catch (e) {
                // nothing remembered: nothing to wait for
            }
            return [];
        },

        saveRevealIcons: function() {
            try {
                const now = this.headerIconLabelsNow();
                if (!now.length) {
                    return;
                }
                const saved = JSON.parse(window.localStorage.getItem(this.revealIconsKey) || 'null');
                // A reveal that came without an icon that was there before (it was
                // late, or the plugin was switched off) only counts after three
                // in a row, so one slow load doesn't make the next ones wait less
                const missing = this.expectedHeaderIcons().filter((label) => now.indexOf(label) === -1);
                const missKey = this.revealIconsKey + '.miss';
                const misses = missing.length ? (parseInt(window.localStorage.getItem(missKey), 10) || 0) + 1 : 0;
                if (missing.length && misses < 3) {
                    window.localStorage.setItem(missKey, String(misses));
                    return;
                }
                window.localStorage.removeItem(missKey);
                const list = [now].concat(Array.isArray(saved) ? saved.slice(0, 1) : []);
                window.localStorage.setItem(this.revealIconsKey, JSON.stringify(list));
            } catch (e) {
                // only the wait for late icons is lost
            }
        },

        // Kept a moment after the header was shown, so that what came just too
        // late is waited for next time
        saveRevealIconsSoon: function() {
            const toolbar = document.querySelector('.MuiAppBar-root > .MuiToolbar-root');
            window.setTimeout(() => {
                if (toolbar && toolbar.isConnected) {
                    this.saveRevealIcons();
                }
            }, 700);
        },

        ensureFadeStyle: function() {
            if (document.getElementById('customTabsHeaderFade')) {
                return;
            }
            const rest = '.MuiAppBar-root .MuiToolbar-root > .MuiStack-root > :not(a[href="#/"]),'
                + '.MuiAppBar-root .MuiToolbar-root > :not(.MuiStack-root)';
            const style = document.createElement('style');
            style.id = 'customTabsHeaderFade';
            // The fade is an animation, which other styles' transitions can't cut short
            style.textContent = '@keyframes customTabsFade{from{opacity:0}to{opacity:1}}'
                + 'html.customTabsReveal ' + rest.split(',').join(',html.customTabsReveal ')
                + '{animation:customTabsFade .7s ease-out both !important}'
                + '.customTabsLate{animation:customTabsFade .5s ease-out both}'
                + 'html.customTabsHold ' + rest.split(',').join(',html.customTabsHold ')
                + '{opacity:0 !important;pointer-events:none !important}';
            // Jellyfin's stock logo is swapped for the site's own by the custom
            // CSS, which arrives a little later: the logo's picture (not its
            // name) waits for that stylesheet so the stock one never shows
            // (the whole logo link waits, so the name never shows before the
            // picture and then slides sideways when the picture arrives)
            style.textContent += 'a[href="#/"]{transition:opacity .25s ease}'
                + 'html.customTabsLogoWait .MuiAppBar-root .MuiToolbar-root a[href="#/"]{opacity:0 !important}';
            document.head.appendChild(style);
        },

        // Fades in what is added to the header for the next few seconds.
        // Only what is new: something moved to its place in the order was
        // visible already, and would blink.
        fadeLateItems: function(onChange) {
            if (this.stopLate) {
                this.stopLate();
            }
            const header = document.querySelector('.MuiAppBar-root .MuiToolbar-root');
            if (!header) {
                return;
            }
            const seen = new WeakSet(header.querySelectorAll('*'));
            const observer = new MutationObserver((records) => {
                if (onChange) {
                    onChange();
                }
                for (const record of records) {
                    record.addedNodes.forEach((node) => {
                        if (node.nodeType === 1 && !seen.has(node)) {
                            seen.add(node);
                            node.querySelectorAll('*').forEach((el) => seen.add(el));
                            node.classList.add('customTabsLate');
                        }
                    });
                }
            });
            observer.observe(header, { childList: true, subtree: true });
            const stop = () => {
                observer.disconnect();
                if (this.stopLate === stop) {
                    this.stopLate = null;
                }
            };
            this.stopLate = stop;
            window.setTimeout(stop, 8000);
        },

        // Leaving the dashboard (or the video player) draws a new header
        // without a page load. It fades in the same way: its tabs and icons
        // wait until they are in place, about a second at most.
        fadeNewToolbar: function() {
            const root = document.documentElement;
            const toolbar = document.querySelector('.MuiAppBar-root > .MuiToolbar-root');
            if (!toolbar || toolbar === this.fadeToolbar) {
                return;
            }
            const first = !this.fadeToolbar;
            this.fadeToolbar = toolbar;
            if (this.stopToolbarFade) {
                this.stopToolbarFade();
            }
            const onDashboard = () => document.body.classList.contains('dashboardDocument')
                || /^#\/(dashboard|configurationpage|metadata)/i.test(window.location.hash || '');
            // The page's first header belongs to startHeaderFade
            if (first || root.classList.contains('customTabsHold') || this.fadeInHeader === false
                || !document.head || !this.isAuthenticated() || onDashboard()) {
                return;
            }

            this.ensureFadeStyle();
            root.classList.remove('customTabsReveal');
            root.classList.add('customTabsHold');
            // Opened on the dashboard, so the tabs were never set up: do it now
            // rather than after they are shown
            if (!this.modernObserver && this.isModernLayout()) {
                this.initModern();
            }

            const t0 = performance.now();
            let last = t0;
            const expected = this.expectedHeaderIcons();
            const observer = new MutationObserver(() => { last = performance.now(); });
            observer.observe(toolbar, { childList: true, subtree: true });
            const stop = () => {
                window.clearInterval(timer);
                observer.disconnect();
                root.classList.remove('customTabsHold');
                this.stopToolbarFade = null;
            };
            const timer = window.setInterval(() => {
                const now = performance.now();
                if (!toolbar.isConnected || onDashboard()) {
                    stop();
                    return;
                }
                const present = this.headerIconLabelsNow();
                const ready = this.headerSynced && !!toolbar.querySelector(':scope > .MuiStack-root')
                    && expected.every((label) => present.indexOf(label) !== -1);
                if ((ready && now - last >= 100) || now - t0 >= 1200) {
                    this.fadeLateItems();
                    root.classList.add('customTabsReveal');
                    stop();
                    window.setTimeout(() => root.classList.remove('customTabsReveal'), 900);
                }
            }, 50);
            this.stopToolbarFade = stop;
        },

        // Until the header is complete (Jellyfin's tabs and icons, this
        // plugin's tabs, what other plugins usually add) its tabs and icons
        // stay transparent and then fade in together. What other plugins add
        // is waited for only briefly once this plugin's part is done; anything
        // later fades in by itself. Only on a page load of a signed-in browser
        // that already knows the settings, never on the sign-in page, and
        // always shown after 4.5 seconds at the latest.
        startHeaderFade: function() {
            if (this.fadeStarted) {
                return;
            }
            this.fadeStarted = true;

            let enabled = false;
            try {
                const saved = JSON.parse(window.localStorage.getItem(this.bootKey) || 'null');
                const order = saved && saved.o;
                const flag = order && (order.FadeInHeader !== undefined ? order.FadeInHeader : order.fadeInHeader);
                enabled = !!saved && flag !== false
                    && !!window.localStorage.getItem('jellyfin_credentials')
                    && !/login|startup|wizard|selectserver|forgotpassword|dashboard|configurationpage/i.test(window.location.hash || '');
            } catch (e) {
                enabled = false;
            }
            // Where the logo sits once the page has settled, for the next load
            const bucketNow = window.innerWidth >= 1100 ? 'wide' : (window.innerWidth >= 700 ? 'mid' : 'narrow');
            window.setTimeout(() => {
                const link = document.querySelector('.MuiAppBar-root .MuiToolbar-root > .MuiStack-root a[href="#/"]');
                if (link && !document.documentElement.classList.contains('customTabsHold')) {
                    // the held-back space is no longer needed: measure the real place
                    link.closest('.MuiStack-root').style.marginLeft = '';
                    if (this.stopLate) {
                        this.stopLate();
                    }
                    try {
                        window.localStorage.setItem('customTabs.logoLeft.v1.' + bucketNow, String(Math.round(link.getBoundingClientRect().left)));
                    } catch (e) {
                        // only the steadier first paint is lost
                    }
                }
            }, 8000);

            if (!enabled || !document.head) {
                return;
            }

            this.ensureFadeStyle();
            document.documentElement.classList.add('customTabsHold', 'customTabsLogoWait');

            // Something added late at the start of the header (KefinTweaks' menu
            // button, for one) would push the logo and name sideways. Where
            // the logo ended up last time is remembered per window size, and
            // the space is kept free from the start while the header waits.
            const bucket = window.innerWidth >= 1100 ? 'wide' : (window.innerWidth >= 700 ? 'mid' : 'narrow');
            const leftKey = 'customTabs.logoLeft.v1.' + bucket;
            let cachedLeft = 0;
            try {
                cachedLeft = parseFloat(window.localStorage.getItem(leftKey)) || 0;
            } catch (e) {
                cachedLeft = 0;
            }
            const logoParts = () => {
                const stack = document.querySelector('.MuiAppBar-root .MuiToolbar-root > .MuiStack-root');
                const link = stack && stack.querySelector('a[href="#/"]');
                return link ? { stack, link } : null;
            };
            // Where the logo is without the space kept free for it
            const naturalLeft = () => {
                const parts = logoParts();
                return parts ? parts.link.getBoundingClientRect().left - (parseFloat(parts.stack.style.marginLeft) || 0) : null;
            };
            const settle = () => {
                const parts = logoParts();
                if (!parts || !cachedLeft) {
                    return;
                }
                parts.stack.style.marginLeft = '';
                const need = cachedLeft - parts.link.getBoundingClientRect().left;
                if (need > 2 && need < 240) {
                    parts.stack.style.marginLeft = need + 'px';
                }
            };

            const t0 = performance.now();
            let last = t0;
            let timer = 0;
            let logoTimer = 0;
            let syncedAt = 0;
            let left = null;
            const expected = this.expectedHeaderIcons();
            const observer = new MutationObserver((records) => {
                for (const record of records) {
                    const target = record.target && record.target.nodeType === 1 ? record.target : record.target.parentElement;
                    if (record.type === 'attributes' && target) {
                        // A class written back with the same classes (KefinTweaks' buttons
                        // do this over and over) is not a change of the header
                        const tokens = (value) => (value || '').split(/\s+/).filter(Boolean).sort().join(' ');
                        if (tokens(record.oldValue) === tokens(target.getAttribute(record.attributeName))) {
                            continue;
                        }
                    }
                    if (target && target.closest && target.closest('.MuiAppBar-root')) {
                        last = performance.now();
                        settle();
                        return;
                    }
                }
            });
            observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['class', 'href', 'title'] });

            // Has the site's own logo replaced the stock picture yet? Asked of the
            // picture itself, so it works however the custom CSS arrives.
            const swapKey = 'customTabs.logoSwap.v1';
            let swapKnown = '';
            try {
                swapKnown = window.localStorage.getItem(swapKey) || '';
            } catch (e) {
                swapKnown = '';
            }
            const logoReady = (elapsed) => {
                const parts = logoParts();
                const img = parts && parts.link.querySelector('img');
                if (!img) {
                    return false;
                }
                const content = window.getComputedStyle(img).content || '';
                if (content.indexOf('url(') === 0) {
                    try {
                        window.localStorage.setItem(swapKey, 'swap');
                    } catch (e) {
                        // learned again next time
                    }
                    return true;
                }
                if (swapKnown === 'none') {
                    return true;
                }
                if (elapsed >= 2500) {
                    try {
                        window.localStorage.setItem(swapKey, 'none');
                    } catch (e) {
                        // learned again next time
                    }
                    return true;
                }
                return false;
            };
            const reveal = () => {
                window.clearInterval(timer);
                observer.disconnect();
                // Anything that arrives in the header after this (KefinTweaks' menu
                // button) fades in by itself, and the logo's space stays held
                // until it has arrived
                this.fadeLateItems(settle);
                this.saveRevealIconsSoon();
                const root = document.documentElement;
                root.classList.add('customTabsReveal');
                root.classList.remove('customTabsHold');
                window.setTimeout(() => root.classList.remove('customTabsReveal'), 900);
            };

            // The logo doesn't wait for the rest, and the rest not for the logo
            logoTimer = window.setInterval(() => {
                const elapsed = performance.now() - t0;
                if (elapsed >= 4000 || logoReady(elapsed)) {
                    window.clearInterval(logoTimer);
                    document.documentElement.classList.remove('customTabsLogoWait');
                }
            }, 50);

            timer = window.setInterval(() => {
                const now = performance.now();
                const elapsed = now - t0;
                if (elapsed >= 4500) {
                    reveal();
                    return;
                }

                if (!document.querySelector('.MuiAppBar-root .MuiToolbar-root')) {
                    // no newer header (classic layout): nothing to wait for
                    if (elapsed >= 3000) {
                        reveal();
                    }
                    return;
                }

                if (!this.headerSynced) {
                    return;
                }
                syncedAt = syncedAt || now;
                this.clearMenuButton(document.querySelector('.MuiAppBar-root .MuiToolbar-root'));
                settle();
                // Late styles move the header without changing its elements
                const leftNow = naturalLeft();
                if (left === null || leftNow === null || Math.abs(leftNow - left) > 1) {
                    left = leftNow;
                    last = now;
                }

                // Complete: everything that was there at the last two page loads
                // is there again, and the logo has been pushed to its place. What
                // is missing longer than usual isn't waited for.
                const waited = now - syncedAt;
                const present = this.headerIconLabelsNow();
                const complete = expected.length > 0 && expected.every((label) => present.indexOf(label) !== -1)
                    && (!cachedLeft || (left !== null && Math.abs(cachedLeft - left) <= 2));
                if ((complete || waited >= 700) && now - last >= 100 || waited >= 1200) {
                    reveal();
                }
            }, 50);
        },

        // Fetch the tab configuration once and share it between both layouts.
        // When this browser already knows the settings it answers from them
        // straight away, so the header is right at first paint, and checks
        // them against the server in the background.
        loadConfigs: function() {
            if (this.configPromise) {
                return this.configPromise;
            }

            const boot = this.readBoot();
            // The order is optional (older servers lack it): a failure means defaults
            const fresh = Promise.all([
                this.getJson('CustomTabs/Config'),
                this.getJson('CustomTabs/Order').catch(() => undefined)
            ]).then(([configs, order]) => {
                configs = configs || [];
                if (!this.hasSavedSignIn()) {
                    return []; // signed out while this was loading
                }
                if (!boot) {
                    this.configs = configs;
                    this.applyTabOrder(order);
                    if (order !== undefined) {
                        this.writeBoot(configs, order);
                    }
                    return this.configs;
                }

                // No answer for the order: keep what is shown, nothing to compare
                const same = order === undefined
                    || (JSON.stringify(this.stripContent(configs)) === JSON.stringify(boot.c)
                        && JSON.stringify(order) === JSON.stringify(boot.o));
                if (same) {
                    // fill in the tabs' content
                    this.configs.forEach((config, i) => {
                        if (configs[i]) {
                            config.ContentHtml = configs[i].ContentHtml;
                        }
                    });
                    window.sessionStorage.removeItem('customTabs.reloaded');
                } else {
                    this.applyChangedSettings(configs, order);
                }
                return this.configs;
            });

            if (boot) {
                this.configs = boot.c.map((config) => Object.assign({ ContentHtml: '' }, config));
                this.applyTabOrder(boot.o);
                fresh.catch((error) => {
                    console.error('CustomTabs: Error fetching tab configs:', error);
                });
                this.configPromise = Promise.resolve(this.configs);
                return this.configPromise;
            }

            this.configPromise = fresh.catch((error) => {
                console.error('CustomTabs: Error fetching tab configs:', error);
                this.configPromise = null;
                return [];
            });
            return this.configPromise;
        },

        // The settings changed since this browser last saved them. The newer
        // header and the dashboard take them over as they are; the classic tab
        // bar is only built once, so there the page starts over (once).
        applyChangedSettings: function(configs, order) {
            this.writeBoot(configs, order);
            if (!this.isModernLayout() && document.querySelector('.emby-tabs-slider [id^="customTabButton_"]')) {
                try {
                    if (window.sessionStorage.getItem('customTabs.reloaded') !== '1') {
                        window.sessionStorage.setItem('customTabs.reloaded', '1');
                        window.location.reload();
                    }
                } catch (e) {
                    // blocked storage: the new settings apply on the next load
                }
                return;
            }

            const tabsChanged = JSON.stringify(this.stripContent(configs)) !== JSON.stringify(this.stripContent(this.configs));
            if (tabsChanged) {
                this.removeInjectedTabs();
                document.querySelectorAll('.customTabsUserMenuTab').forEach((el) => {
                    if (el.__ctUserMenuTab !== undefined) {
                        el.remove();
                    }
                });
            }
            this.configs = configs;
            this.configPromise = Promise.resolve(configs);
            this.applyTabOrder(order);
            if (this.isModernLayout()) {
                this.initModern();
            }
            this.ensureSettingsLinks();
        },

        // Called by the settings page after saving, so this browser has the
        // new settings before the next page load
        settingsSaved: function() {
            return Promise.all([this.getJson('CustomTabs/Config'), this.getJson('CustomTabs/Order')])
                .then(([configs, order]) => this.applyChangedSettings(configs || [], order))
                .catch((error) => console.warn('CustomTabs: could not take over the saved settings', error));
        },

        // The header order set on the settings page; missing on older servers
        applyTabOrder: function(order) {
            // { Tabs, HeaderIcons }; casing depends on the server's JSON settings
            // A plain array is the tab order on its own
            order = Array.isArray(order) ? { Tabs: order } : (order || {});
            const tabs = order.Tabs || order.tabs;
            const icons = order.HeaderIcons || order.headerIcons;
            this.tabOrder = Array.isArray(tabs) ? tabs : [];
            this.headerIconOrder = Array.isArray(icons) ? icons : [];
            const hiddenTabs = order.HiddenTabs || order.hiddenTabs;
            const hiddenIcons = order.HiddenHeaderIcons || order.hiddenHeaderIcons;
            this.hiddenTabs = Array.isArray(hiddenTabs) ? hiddenTabs.map((k) => String(k).toLowerCase()) : [];
            this.hiddenHeaderIcons = Array.isArray(hiddenIcons) ? hiddenIcons.map((k) => String(k).toLowerCase()) : [];
            const menuOrder = order.UserMenuOrder || order.userMenuOrder;
            this.userMenuOrder = Array.isArray(menuOrder) ? menuOrder.map((k) => String(k).toLowerCase()) : [];
            this.applyUserMenuSettings(order.UserMenu || order.userMenu);
            this.leftMenu = this.readMenuSettings(order.LeftMenu || order.leftMenu);
            this.dashboardMenu = this.readMenuSettings(order.DashboardMenu || order.dashboardMenu);
            this.leftMenuVersion++;
            if (this.scheduleLeftMore) {
                this.scheduleLeftMore();
            }
            const menuIcons = order.UserMenuHeaderIcons || order.userMenuHeaderIcons;
            this.userMenuHeaderIcons = Array.isArray(menuIcons) ? menuIcons.map((k) => String(k).toLowerCase()) : [];
            const hiddenDrawer = order.HiddenDrawerTabs || order.hiddenDrawerTabs;
            this.hiddenDrawerTabs = Array.isArray(hiddenDrawer) ? hiddenDrawer.map((k) => String(k).toLowerCase()) : [];
            const showLink = order.ShowSettingsLink !== undefined ? order.ShowSettingsLink : order.showSettingsLink;
            this.showSettingsLink = showLink !== false;
            const fade = order.FadeInHeader !== undefined ? order.FadeInHeader : order.fadeInHeader;
            this.fadeInHeader = fade !== false;
            const group = order.DashboardGroup || order.dashboardGroup;
            this.dashboardGroup = group ? {
                name: 'KyleRobi Catalog',
                pages: group.Pages || group.pages || []
            } : null;
            this.headerIconOverrides = {};
            const iconOverrides = order.HeaderIconOverrides || order.headerIconOverrides;
            (Array.isArray(iconOverrides) ? iconOverrides : []).forEach((o) => {
                const key = String((o && (o.Key || o.key)) || '').toLowerCase();
                if (key) {
                    this.headerIconOverrides[key] = {
                        Title: (o.Title || o.title || '').trim(),
                        Icon: o.Icon || o.icon || '',
                        ImageUrl: o.ImageUrl || o.imageUrl || '',
                        TintImage: !!(o.TintImage || o.tintImage)
                    };
                }
            });
            const overrides = order.TabOverrides || order.tabOverrides;
            this.tabOverrides = {};
            (Array.isArray(overrides) ? overrides : []).forEach((o) => {
                const key = String((o && (o.Key || o.key)) || '').toLowerCase();
                if (key) {
                    this.tabOverrides[key] = {
                        Title: o.Title || o.title || '',
                        Icon: o.Icon || o.icon || '',
                        ImageUrl: o.ImageUrl || o.imageUrl || '',
                        HideTitle: !!(o.HideTitle || o.hideTitle),
                        HideIcon: !!(o.HideIcon || o.hideIcon),
                        TintImage: !!(o.TintImage || o.tintImage)
                    };
                }
            });
        },

        // A "Tabs and Menus" link to this plugin's settings page, for admins: in
        // the user menu (profile picture) of the newer header, and in the
        // Admin section of the Settings page. Jellyfin only shows its own
        // admin links (Dashboard, Metadata) to admins, so the link is added
        // next to them and inherits that check. Turned off with
        // ShowSettingsLink on the settings page.
        settingsPageHash: '#/configurationpage?name=' + encodeURIComponent('Tabs and Menus'),

        // This plugin's own entry had another name up to 2.0.0. The settings
        // page would list the remembered one as an entry that isn't there.
        renameSeenEntry: function() {
            try {
                const old = window.localStorage.getItem('customTabs.userMenu') || '';
                const renamed = old.replace('{"key":"stock:custom tabs","label":"Custom Tabs"}', '{"key":"stock:tabs and menus","label":"Tabs and Menus"}');
                if (renamed !== old) {
                    window.localStorage.setItem('customTabs.userMenu', renamed);
                }
            } catch (e) {
                // storage blocked: nothing was remembered
            }
        },

        startSettingsLink: function() {
            if (this.settingsLinkStarted) {
                return;
            }
            this.settingsLinkStarted = true;
            this.renameSeenEntry();

            this.loadConfigs().then(() => {
                this.settingsLinkReady = true;
                this.ensureSettingsLinks();

                let pending = false;
                this.settingsLinkObserver = new MutationObserver(() => {
                    // Right away, before the new toolbar or menu is painted
                    this.followToolbar();
                    this.ensureLeftMenus();
                    this.ensureDashboardGroup();
                    if (pending) {
                        return;
                    }
                    pending = true;
                    requestAnimationFrame(() => {
                        pending = false;
                        this.ensureSettingsLinks();
                    });
                });
                this.settingsLinkObserver.observe(document.body, { childList: true, subtree: true });
            });
        },

        ensureSettingsLinks: function() {
            if (!this.settingsLinkReady) {
                return;
            }

            this.ensureLeftMenus();
            this.ensureDashboardGroup();
            this.ensureUserMenuIcons();
            this.ensureUserMenuTabs();
            // With the whole menu edited, the layout below decides the order
            // (arrangeUserMenu's own divider and order would fight it)
            if (!(this.userMenu && this.userMenu.Enabled)) {
                this.arrangeUserMenu();
            }

            if (this.showSettingsLink === false || !this.isAuthenticated()) {
                document.querySelectorAll('.customTabsSettingsLink').forEach((el) => el.remove());
                if (this.isAuthenticated()) {
                    this.ensureUserMenuLayout();
                }
                return;
            }

            this.ensureUserMenuSettingsLink();
            this.ensurePreferencesSettingsLink();
            this.ensureUserMenuLayout();
        },

        // The Dashboard's menu lists every plugin's page. Those of the
        // catalog's plugins go under one item that folds. Jellyfin's own
        // links are only hidden; the copies here click them. It can't be moved
        // or changed: when the menu is edited, it stays at the end of the
        // section with the Plugins page (see .customTabsCatalogPlace).
        catalogLinks: function(list) {
            const settings = this.isAuthenticated() ? this.dashboardGroup : null;
            const pageOf = (link) => new URLSearchParams((link.getAttribute('href') || '').split('?')[1] || '').get('name') || '';
            const links = settings ? Array.from(list.querySelectorAll('a[href*="configurationpage"]'))
                .filter((link) => !link.closest('.customTabsDashGroup') && settings.pages.indexOf(pageOf(link)) !== -1) : [];
            return links.length < 2 ? [] : links;
        },

        ensureDashboardGroup: function() {
            const list = document.querySelector('ul[aria-labelledby="plugins-subheader"]');
            if (!list) {
                return;
            }
            if (this.dashboardList !== list) {
                this.dashboardList = list;
                if (this.dashboardObserver) {
                    this.dashboardObserver.disconnect();
                }
                // Jellyfin rewrites a link's classes when its page opens
                this.dashboardObserver = new MutationObserver(() => this.ensureDashboardGroup());
                this.dashboardObserver.observe(list, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'href'] });
            }

            const settings = this.dashboardGroup;
            const place = list.parentElement.querySelector('.customTabsCatalogPlace');
            let root = list.parentElement.querySelector('.customTabsDashGroup');
            const links = Array.from(list.querySelectorAll('a[href*="configurationpage"]')).filter((link) => !link.closest('.customTabsDashGroup'));
            const members = this.catalogLinks(list);
            links.forEach((link) => {
                const grouped = members.indexOf(link) !== -1;
                if (link.classList.contains('customTabsGrouped') !== grouped) {
                    link.classList.toggle('customTabsGrouped', grouped);
                }
            });
            if (!members.length) {
                if (root) {
                    root.remove();
                }
                return;
            }

            this.ensureIconStyles();
            const copyOf = (link) => {
                const copy = link.cloneNode(true);
                copy.classList.remove('customTabsGrouped', 'Mui-focusVisible');
                copy.removeAttribute('id');
                copy.querySelectorAll('.MuiTouchRipple-root').forEach((el) => el.remove());
                return copy;
            };
            if (!root) {
                root = document.createElement('li');
                root.className = 'customTabsDashGroup';
                root.style.listStyle = 'none';
                const look = copyOf(members[0]);
                const head = document.createElement('div');
                head.className = look.className;
                head.classList.remove('Mui-selected');
                head.setAttribute('role', 'button');
                head.setAttribute('tabindex', '0');
                head.append(...look.childNodes);
                const arrow = document.createElement('span');
                arrow.setAttribute('aria-hidden', 'true');
                head.appendChild(arrow);
                const toggle = () => {
                    const start = { StartCollapsed: true };
                    this.setFolded('dashboard', start, !this.isFolded('dashboard', start));
                    this.ensureDashboardGroup();
                };
                head.addEventListener('click', (e) => {
                    // On phones Jellyfin closes the menu on any click it hears of
                    e.stopPropagation();
                    toggle();
                });
                head.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggle();
                    }
                });
                const box = document.createElement('div');
                box.setAttribute('role', 'group');
                root.append(head, box);
            }
            if (place ? root.previousSibling !== place : root.parentElement !== list) {
                if (place) {
                    place.after(root);
                } else {
                    list.appendChild(root);
                }
            }
            const indent = place ? place.dataset.ctIndent : '';
            if (root.style.marginInlineStart !== indent) {
                root.style.marginInlineStart = indent;
            }

            const [head, box] = root.children;
            const folded = this.isFolded('dashboard', { StartCollapsed: true });
            const label = head.querySelector('.MuiListItemText-primary') || head.querySelector('.MuiListItemText-root');
            const signature = JSON.stringify([settings.name, folded, members.map((link) => copyOf(link).outerHTML)]);
            if (root.__ctSig === signature) {
                return;
            }
            root.__ctSig = signature;
            label.textContent = settings.name;
            // The catalog's logo, in the menu's own icon colour and size
            const icon = head.querySelector('.MuiListItemIcon-root');
            if (icon) {
                icon.innerHTML = '<svg viewBox="179 160 680 680" style="width:1.5rem;height:1.5rem" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">'
                    + '<path stroke-width="112" d="M325 270V730M660 270L455 500L660 730"/><path fill="currentColor" stroke-width="40" d="M668 445V555L750 500Z"/></svg>';
            }
            box.setAttribute('aria-label', settings.name);
            box.hidden = folded;
            head.setAttribute('aria-expanded', String(!folded));
            head.lastElementChild.className = 'material-icons ' + (folded ? 'expand_more' : 'expand_less');
            // Closed, it shows that the open page is one of its own
            head.classList.toggle('Mui-selected', folded && members.some((link) => link.classList.contains('Mui-selected')));

            const focused = Array.from(box.children).indexOf(document.activeElement);
            box.replaceChildren(...members.map((link) => {
                const copy = copyOf(link);
                copy.addEventListener('click', (e) => {
                    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) {
                        return; // a new tab or window, as with any link
                    }
                    const own = links.find((el) => el === link && el.isConnected)
                        || Array.from(list.querySelectorAll('a.customTabsGrouped')).find((el) => el.getAttribute('href') === copy.getAttribute('href'));
                    if (own) {
                        e.preventDefault();
                        own.click();
                    }
                });
                return copy;
            }));
            if (focused !== -1 && box.children[focused]) {
                box.children[focused].focus();
            }
        },

        // A button moved to the user menu stays in the header out of sight. Its
        // popup opens next to it, so it is put over the profile picture for the
        // click, where a popup belongs.
        placeOverAvatar: function(button, anchor) {
            const avatar = anchor || document.querySelector('header button[aria-controls="app-user-menu"], header .MuiIconButton-root:has(.MuiAvatar-root)');
            if (!avatar || !button) {
                return;
            }
            const target = avatar.getBoundingClientRect();
            const set = (name, value) => button.style.setProperty(name, value, 'important');
            set('position', 'fixed');
            set('right', 'auto');
            set('bottom', 'auto');
            set('left', '0px');
            set('top', '0px');
            set('width', target.width + 'px');
            set('height', target.height + 'px');
            // KefinTweaks draws its skin picker about 50px past the right edge
            // of the button it belongs to
            const shift = button.hasAttribute('data-kefin-custom-menu-top-right') ? 50 : 0;
            const own = button.getBoundingClientRect();
            set('left', (target.left - shift - own.left) + 'px');
            set('top', (target.top - own.top) + 'px');
        },

        releasePlacement: function(button) {
            ['position', 'right', 'bottom', 'left', 'top', 'width', 'height'].forEach((name) => button.style.removeProperty(name));
        },

        // Header icons moved to the user menu (UserMenuHeaderIcons): one
        // menu item each, below Jellyfin's own items, that closes the menu and
        // clicks the original button, which stays in the header out of sight
        ensureUserMenuIcons: function() {
            const menu = document.getElementById('app-user-menu');
            const buttons = this.isAuthenticated()
                ? Array.from(document.querySelectorAll('.customTabsInUserMenu'))
                : [];
            if (!menu) {
                return;
            }

            const existing = Array.from(menu.querySelectorAll('.customTabsUserMenuIcon'));
            const seenLabels = new Set();
            const wanted = buttons.map((button) => ({
                button,
                label: this.nativeButtonLabel(button) || '',
                rank: this.userMenuRank(this.headerIconKeys(button))
            }))
                // A header can hold the same button twice (a plugin drawing
                // it again, or a wide and a narrow copy): one menu item each
                .filter((entry) => entry.label && !seenLabels.has(entry.label.toLowerCase()) && seenLabels.add(entry.label.toLowerCase()))
                .sort((a, b) => a.rank - b.rank);
            // Whatever order they are in: that is up to arrangeUserMenu or
            // ensureUserMenuLayout. Comparing it here too rebuilt the items on
            // every pass once the layout had moved them, so no click landed.
            const current = existing.map((el) => el.getAttribute('data-label') + (el.getAttribute('data-look') || '')).sort();
            const labels = wanted.map((entry) => entry.label + this.headerIconLook(entry.button)).sort();
            if (current.length === labels.length && current.every((label, i) => label === labels[i])) {
                return;
            }
            existing.forEach((el) => el.remove());
            if (!wanted.length) {
                return;
            }

            const template = menu.querySelector('.MuiMenuItem-root:not(.customTabsUserMenuTab)');
            if (!template) {
                return;
            }

            wanted.forEach((entry) => {
                const item = template.cloneNode(true);
                item.classList.add('customTabsUserMenuIcon');
                item.classList.remove('Mui-focusVisible', 'Mui-selected', 'customTabsSettingsLink');
                item.removeAttribute('id');
                item.removeAttribute('href');
                item.setAttribute('role', 'menuitem');
                item.setAttribute('tabindex', '-1');
                item.setAttribute('data-label', entry.label);
                item.setAttribute('data-look', this.headerIconLook(entry.button));
                item.__ctMenuRank = entry.rank;

                const iconBox = item.querySelector('.MuiListItemIcon-root');
                if (iconBox) {
                    const icon = this.headerIconCopy(entry.button);
                    iconBox.replaceChildren(...(icon ? [icon] : []));
                }

                const text = item.querySelector('.MuiListItemText-root .MuiTypography-root') || item.querySelector('.MuiListItemText-root');
                if (text) {
                    const shown = this.headerIconTitle(entry.button) || entry.label;
                    text.textContent = shown.charAt(0).toUpperCase() + shown.slice(1);
                    // The menu's own editing knows a renamed icon by its original name
                    const o = this.headerIconOverride(entry.button);
                    if (o && o.Title) {
                        const own = entry.label.charAt(0).toUpperCase() + entry.label.slice(1);
                        const base = (name) => name.replace(/\s+/g, ' ').trim().replace(/\s*\([^)]*\)\s*$/, '');
                        item.dataset.ctMenuKey = 'stock:' + base(own).toLowerCase();
                        item.dataset.ctMenuLabel = base(own);
                        item.dataset.ctMenuBase = base(this.menuEntryLabel(item));
                        item.dataset.ctMenuShown = text.textContent;
                        delete item.dataset.ctMenuTitle;
                    }
                }

                item.addEventListener('click', (e) => {
                    e.preventDefault();
                    // Find it again: plugins may have re-rendered the button
                    const target = Array.from(document.querySelectorAll('.customTabsInUserMenu'))
                        .find((b) => (this.nativeButtonLabel(b) || '') === entry.label) || entry.button;
                    const backdrop = menu.querySelector('.MuiBackdrop-root');
                    if (backdrop) {
                        backdrop.click();
                    }
                    // After the menu has closed, so the popup isn't closed with it
                    const clickable = target.matches('button, a, [role="button"]') ? target
                        : target.querySelector('button, a, [role="button"]') || target;
                    setTimeout(() => {
                        this.placeOverAvatar(clickable);
                        clickable.click();
                        // Popups that open next to the clicked button (KefinTweaks'
                        // skin picker, Cast, SyncPlay) have been placed by now
                        setTimeout(() => this.releasePlacement(clickable), 400);
                    }, 50);
                });

                // arrangeUserMenu puts it in its place
                template.parentElement.appendChild(item);
            });
        },

        // Place in the saved user menu order of an item with any of these
        // keys; items it doesn't mention come after the ones it does
        userMenuRank: function(keys) {
            const order = this.userMenuOrder || [];
            const places = keys.map((key) => order.indexOf(String(key).toLowerCase())).filter((at) => at !== -1);
            return places.length ? Math.min(...places) : order.length;
        },

        // Puts the header icons and tabs in the user menu in one shared
        // order, below Jellyfin's own items and a divider. Both are already
        // sorted among themselves, so this only interleaves them (icons
        // first where neither is listed).
        arrangeUserMenu: function() {
            const menu = document.getElementById('app-user-menu');
            if (!menu) {
                return;
            }

            const ours = Array.from(menu.querySelectorAll('.customTabsUserMenuIcon, .customTabsUserMenuTab'))
                .filter((el) => el.__ctMenuRank !== undefined);
            let divider = menu.querySelector('.customTabsUserMenuDivider');
            if (!ours.length) {
                if (divider) {
                    divider.remove();
                }
                return;
            }

            if (!divider) {
                const template = menu.querySelector('.MuiDivider-root');
                if (template) {
                    divider = template.cloneNode(true);
                    divider.classList.add('customTabsUserMenuDivider');
                }
            }

            const isTab = (el) => (el.__ctUserMenuTab !== undefined ? 1 : 0);
            const desired = ours.slice().sort((a, b) => a.__ctMenuRank - b.__ctMenuRank || isTab(a) - isTab(b));
            if (divider) {
                desired.unshift(divider);
            }

            // Only checks that they sit together in this order, not that they
            // are last: another plugin may add its own items after them
            if (desired.every((el, i) => el.isConnected && (i === 0 || desired[i - 1].nextSibling === el))) {
                return;
            }
            const list = ours[0].parentElement;
            desired.forEach((el) => list.appendChild(el));
        },

        // Custom tabs with ShowInUserMenu, in the user menu order; ones it
        // doesn't mention follow the tab order, then the header icon order
        userMenuTabs: function() {
            const order = (this.tabOrder || []).concat(this.headerIconOrder || []).map((key) => String(key).toLowerCase());
            const rank = (config) => {
                const at = config.Id ? order.indexOf(`custom:${config.Id}`.toLowerCase()) : -1;
                return at === -1 ? order.length : at;
            };
            return (this.configs || [])
                .map((config, index) => ({ config, index, menuRank: this.userMenuRank(config.Id ? [`custom:${config.Id}`] : []) }))
                .filter((entry) => entry.config.ShowInUserMenu)
                .sort((a, b) => a.menuRank - b.menuRank || rank(a.config) - rank(b.config) || a.index - b.index);
        },

        // One user menu item per such tab, below Jellyfin's own items
        ensureUserMenuTabs: function() {
            const menu = document.getElementById('app-user-menu');
            if (!menu) {
                return;
            }

            // Recognised by a property, not the class: another plugin may copy
            // one of these items to make its own, class included
            const existing = Array.from(menu.querySelectorAll('.customTabsUserMenuTab'))
                .filter((el) => el.__ctUserMenuTab !== undefined);
            const wanted = this.isAuthenticated() ? this.userMenuTabs() : [];
            if (existing.length === wanted.length
                && wanted.every((entry) => existing.some((el) => el.__ctUserMenuTab === entry.index))) {
                return;
            }
            existing.forEach((el) => el.remove());

            // A link item of Jellyfin's own (Profile)
            const template = menu.querySelector('a.MuiMenuItem-root:not(.customTabsUserMenuIcon):not(.customTabsUserMenuTab):not(.customTabsSettingsLink)');
            if (!wanted.length || !template) {
                return;
            }

            this.ensureIconStyles();
            const list = template.parentElement;
            wanted.forEach(({ config, index, menuRank }) => {
                const item = template.cloneNode(true);
                item.__ctUserMenuTab = index;
                item.__ctMenuRank = menuRank;
                item.classList.add('customTabsUserMenuTab');
                item.classList.remove('Mui-focusVisible', 'Mui-selected');
                item.removeAttribute('id');
                item.setAttribute('href', `#/home?tab=${index + 2}`);
                item.setAttribute('tabindex', '-1');

                const iconBox = item.querySelector('.MuiListItemIcon-root');
                if (iconBox) {
                    // Left empty without an icon, so the text lines up
                    const icon = this.buildTabIcon(config);
                    iconBox.replaceChildren(...(icon ? [icon] : []));
                }

                const text = item.querySelector('.MuiListItemText-root .MuiTypography-root') || item.querySelector('.MuiListItemText-root');
                if (text) {
                    text.textContent = config.Title;
                }

                // The link opens the tab; only closing the menu is left to do
                item.addEventListener('click', () => {
                    const backdrop = menu.querySelector('.MuiBackdrop-root');
                    if (backdrop) {
                        backdrop.click();
                    }
                });

                // arrangeUserMenu puts it in its place
                list.appendChild(item);
            });
        },

        // The newer header's user menu, which stays in the page (hidden)
        // between openings
        ensureUserMenuSettingsLink: function() {
            const menu = document.getElementById('app-user-menu');
            if (!menu || menu.querySelector('.customTabsSettingsLink')) {
                return;
            }

            const anchor = menu.querySelector('a[href$="/metadata"]') || menu.querySelector('a[href$="/dashboard"]');
            if (!anchor) {
                return;
            }

            const item = anchor.cloneNode(true);
            item.classList.add('customTabsSettingsLink');
            item.classList.remove('Mui-focusVisible', 'Mui-selected');
            item.removeAttribute('id');
            item.setAttribute('href', this.settingsPageHash);
            item.setAttribute('tabindex', '-1');

            const iconBox = item.querySelector('.MuiListItemIcon-root');
            if (iconBox) {
                const icon = document.createElement('span');
                icon.className = 'material-icons';
                icon.setAttribute('aria-hidden', 'true');
                icon.textContent = 'tab';
                // Sized like MUI's own 24px menu icons
                icon.style.cssText = 'font-size:1.5rem;width:1em;height:1em;line-height:1;overflow:hidden;display:inline-block;';
                iconBox.replaceChildren(icon);
            }

            const text = item.querySelector('.MuiListItemText-root .MuiTypography-root') || item.querySelector('.MuiListItemText-root');
            if (text) {
                text.textContent = 'Tabs and Menus';
            }

            // A copied item has none of React's handlers, so close the menu
            // the way a click outside it would
            item.addEventListener('click', () => {
                const backdrop = menu.querySelector('.MuiBackdrop-root');
                if (backdrop) {
                    backdrop.click();
                }
            });

            anchor.after(item);
        },

        // --- Editable user menu -------------------------------------------------
        // Settings: UserMenu (Enabled, RemoveDuplicates, Sections, Items). The
        // newer header's menu is a React list that other plugins add entries
        // to, so entries are only moved, hidden or restyled in place, never
        // rebuilt; each entry is identified by "stock:<name>" (its original
        // name without a trailing "(…)" count) or "custom:<id>" for ours.
        userMenu: { Enabled: false, RemoveDuplicates: true, Sections: [], Items: [] },
        menuParts: {},

        applyUserMenuSettings: function(raw) {
            this.userMenu = this.readMenuSettings(raw);
        },

        // Shared by the user menu and the left menu
        readMenuSettings: function(raw) {
            const get = (o, name) => (o ? (o[name] !== undefined ? o[name] : o[name.charAt(0).toLowerCase() + name.slice(1)]) : undefined);
            const arr = (v) => (Array.isArray(v) ? v : []);
            const lower = (v) => String(v || '').toLowerCase();
            return {
                Enabled: !!get(raw, 'Enabled'),
                RemoveDuplicates: get(raw, 'RemoveDuplicates') !== false,
                Sections: arr(get(raw, 'Sections')).map((s) => ({
                    Id: String(get(s, 'Id') || ''),
                    Title: String(get(s, 'Title') || ''),
                    Collapsible: !!get(s, 'Collapsible'),
                    StartCollapsed: !!get(s, 'StartCollapsed'),
                    Nested: !!get(s, 'Nested') && !!String(get(s, 'Title') || '').trim(),
                    Level: Math.max(0, parseInt(get(s, 'Level'), 10) || 0),
                    Icon: String(get(s, 'Icon') || '').trim(),
                    ImageUrl: String(get(s, 'ImageUrl') || '').trim(),
                    TintImage: !!get(s, 'TintImage'),
                    Keys: arr(get(s, 'Keys')).map(lower)
                })),
                Items: arr(get(raw, 'Items')).map((i) => ({
                    Key: lower(get(i, 'Key')),
                    Title: String(get(i, 'Title') || '').trim(),
                    Icon: String(get(i, 'Icon') || '').trim(),
                    ImageUrl: String(get(i, 'ImageUrl') || '').trim(),
                    TintImage: !!get(i, 'TintImage'),
                    Hidden: !!get(i, 'Hidden'),
                    Url: String(get(i, 'Url') || '').trim(),
                    NewTab: !!get(i, 'NewTab'),
                    AdminOnly: !!get(i, 'AdminOnly')
                })).filter((i) => i.Key)
            };
        },

        // Sections people can fold away by their heading. What someone chose is
        // kept in their browser, under the menu and the section's id. One inside
        // another section always folds.
        foldKey: function(menu, section) {
            return (section.Collapsible || section.Nested || section.Level > 0) && section.Title.trim() ? menu + ':' + (section.Id || section.Title) : '';
        },

        // A nested section is one entry among the others, so no divider sets it
        // apart, nor what follows it without a heading of its own
        joinsPrevious: function(section, previous) {
            return section.Nested || (previous.Nested && !section.Title);
        },

        // Which sections of the layout are drawn, and inside which others
        // (part.parent). An empty one stays for what is inside it if it has a
        // name; otherwise those take its place. part.indent is how far its
        // heading or entry is set in, part.inner how far its entries are.
        nestParts: function(layout, hasEntries) {
            const open = [];
            layout.forEach((part) => {
                while (open.length && (open[open.length - 1].section.Level || 0) >= (part.section.Level || 0)) {
                    open.pop();
                }
                part.parent = open[open.length - 1] || null;
                open.push(part);
            });
            layout.slice().reverse().forEach((part) => {
                part.shown = hasEntries(part) || (!!part.around && !!part.section.Title.trim());
                if (part.parent && (part.shown || part.around)) {
                    part.parent.around = true;
                }
            });
            return layout.filter((part) => {
                while (part.parent && !part.parent.shown) {
                    part.parent = part.parent.parent;
                }
                const up = part.parent;
                part.indent = up ? up.inner + (part.section.Nested || up.section.Nested ? 0 : 1) : 0;
                part.inner = part.indent + (part.section.Nested ? 1 : 0);
                return part.shown;
            });
        },

        // Changes nothing when nothing differs: the menus are watched
        indentMenuPart: function(el, indent) {
            const now = el.classList.contains('customTabsIndent') ? el.style.getPropertyValue('--ct-indent') : '0';
            if (now === String(indent)) {
                return;
            }
            el.classList.toggle('customTabsIndent', indent > 0);
            if (indent > 0) {
                el.style.setProperty('--ct-indent', String(indent));
            } else {
                el.style.removeProperty('--ct-indent');
            }
        },

        foldChoices: null,

        readFoldChoices: function() {
            if (!this.foldChoices) {
                try {
                    this.foldChoices = JSON.parse(window.localStorage.getItem('customTabs.folded') || 'null');
                } catch (e) {
                    this.foldChoices = null;
                }
                if (!this.foldChoices || typeof this.foldChoices !== 'object' || Array.isArray(this.foldChoices)) {
                    this.foldChoices = {};
                }
            }
            return this.foldChoices;
        },

        // A choice is kept with how the section started then ([folded, start]):
        // once the administrator changes that, the choice no longer counts
        isFolded: function(key, section) {
            const choice = this.readFoldChoices()[key];
            const start = !!section.StartCollapsed;
            return Array.isArray(choice) && choice[1] === start ? !!choice[0] : start;
        },

        setFolded: function(key, section, folded) {
            this.foldChoices = null; // another tab may have changed it
            const choices = this.readFoldChoices();
            choices[key] = [folded, !!section.StartCollapsed];
            try {
                window.localStorage.setItem('customTabs.folded', JSON.stringify(choices));
            } catch (e) {
                // storage blocked: it lasts until the page is loaded again
            }
        },

        foldArrow: function() {
            const arrow = document.createElement('span');
            arrow.className = 'material-icons expand_more customTabsFoldArrow';
            arrow.setAttribute('aria-hidden', 'true');
            return arrow;
        },

        menuEntryLabel: function(el) {
            const text = el.querySelector('.MuiListItemText-root') || el;
            return (text.textContent || '').replace(/\s+/g, ' ').trim();
        },

        // The name an entry is known by: the first one seen, lower case, with
        // a trailing "(1 waiting)" style count left off
        menuEntryKey: function(el) {
            const label = this.menuEntryLabel(el);
            const base = label.replace(/\s*\([^)]*\)\s*$/, '');
            // A copy of another entry (plugins make entries by cloning one)
            // carries its key; a new name means a new entry. A name we gave
            // the entry ourselves keeps its key.
            if (el.dataset.ctMenuKey === undefined || (el.dataset.ctMenuBase !== base && el.dataset.ctMenuTitle !== label)) {
                el.dataset.ctMenuKey = 'stock:' + base.toLowerCase();
                el.dataset.ctMenuLabel = base;
                el.dataset.ctMenuBase = base;
                delete el.dataset.ctMenuTitle;
                delete el.dataset.ctMenuShown;
            }
            return el.dataset.ctMenuKey;
        },

        isMenuDivider: function(el) {
            return el.tagName === 'HR' || el.getAttribute('role') === 'separator' || el.classList.contains('MuiDivider-root');
        },

        isMenuEntry: function(el) {
            return !this.isMenuDivider(el) && !el.classList.contains('customTabsMenuHeading')
                && (el.classList.contains('MuiMenuItem-root') || el.getAttribute('role') === 'menuitem');
        },

        safeMenuUrl: function(url) {
            try {
                const parsed = new URL(url, window.location.href);
                return /^(https?:|mailto:)$/.test(parsed.protocol) ? url : '#';
            } catch (e) {
                return '#';
            }
        },

        ensureUserMenuLayout: function() {
            const menu = document.getElementById('app-user-menu');
            const list = menu && (menu.querySelector('ul[role="menu"]') || menu.querySelector('ul.MuiList-root'));
            if (!list) {
                return;
            }
            this.ensureIconStyles();
            const settings = this.userMenu || {};
            if (settings.Enabled && this.userMenuPaused()) {
                return;
            }
            const isAdmin = !!list.querySelector('a[href$="/dashboard"]');
            const items = {};
            (settings.Items || []).forEach((i) => { items[i.Key] = i; });

            // Our own links first, so they take part like any other entry
            if (settings.Enabled) {
                this.syncCustomMenuEntries(list, settings, isAdmin);
            }

            const children = Array.from(list.children);
            const entries = children.filter((el) => this.isMenuEntry(el));

            // Remember the menu as other plugins make it, for the settings page
            if (!settings.Enabled) {
                this.recordUserMenu(children);
            }

            // Duplicates: one entry per name stays, also when plugins give
            // them different addresses (two Watchlists). A tab shown in the
            // menu wins, then the one that is showing already, so the choice
            // doesn't change with the order entries arrive in.
            const kept = {};
            const rank = (el) => (el.classList.contains('customTabsUserMenuTab') ? 2 : 0)
                + (el.classList.contains('customTabsMenuDup') ? 0 : 1);
            if (settings.RemoveDuplicates !== false) {
                entries.filter((el) => !el.dataset.ctCustomId).forEach((el) => {
                    const key = this.menuEntryKey(el);
                    if (!kept[key] || rank(el) > rank(kept[key])) {
                        kept[key] = el;
                    }
                });
            }
            entries.forEach((el) => {
                const dup = settings.RemoveDuplicates !== false && !el.dataset.ctCustomId && kept[this.menuEntryKey(el)] !== el;
                el.classList.toggle('customTabsMenuDup', dup);
            });

            if (!settings.Enabled) {
                entries.forEach((el) => {
                    this.foldMenuEntry(el, false, false);
                    this.indentMenuPart(el, 0);
                });
                return;
            }

            // Per-entry changes
            entries.forEach((el) => {
                const key = el.dataset.ctCustomId ? 'custom:' + el.dataset.ctCustomId : this.menuEntryKey(el);
                const o = items[key];
                el.classList.toggle('customTabsMenuHidden', !!(o && o.Hidden));
                if (!el.dataset.ctCustomId) {
                    this.undoMenuEntryLook(el, o);
                }
                if (o) {
                    this.applyMenuEntryLook(el, o);
                }
            });

            // Sections
            const sections = settings.Sections || [];
            if (!sections.some((s) => s.Keys.length)) {
                return;
            }
            const byKey = {};
            entries.forEach((el) => {
                const key = el.dataset.ctCustomId ? 'custom:' + el.dataset.ctCustomId : this.menuEntryKey(el);
                if (!el.classList.contains('customTabsMenuDup') && !byKey[key]) {
                    byKey[key] = el;
                }
            });
            const isShown = (el) => !el.classList.contains('customTabsMenuHidden') && !el.classList.contains('customTabsMenuDup');
            const used = new Set();
            const layout = sections.map((s) => ({
                section: s,
                els: s.Keys.map((k) => byKey[k]).filter((el) => {
                    if (!el || used.has(el)) {
                        return false;
                    }
                    used.add(el);
                    return true;
                })
            }));
            // Entries no section lists go at the end of the last section
            // (administrator-only ones go at the end of the section that holds
            // the Dashboard link instead)
            const filled = layout.filter((part) => part.section.Keys.length).reverse();
            const last = filled.find((part) => !part.section.Level) || filled[0];
            const loose = entries.filter((el) => !used.has(el) && isShown(el));
            const adminKeys = this.adminMenuKeys();
            const adminPart = layout.find((part) => part.section.Keys.some((k) => k === 'stock:dashboard' || adminKeys.indexOf(k) !== -1));
            loose.forEach((el) => {
                const href = el.getAttribute('href') || '';
                const key = el.dataset.ctCustomId ? 'custom:' + el.dataset.ctCustomId : this.menuEntryKey(el);
                const admin = adminKeys.indexOf(key) !== -1 || el.classList.contains('customTabsSettingsLink')
                    || /\/(dashboard|metadata)(\?|$)|configurationpage/i.test(href)
                    // KefinTweaks' own settings, which only administrators get
                    || /KefinTweaksConfiguration/.test(el.getAttribute('data-kefin-custom-user-menu-link') || '');
                (admin && adminPart ? adminPart : last).els.push(el);
                used.add(el);
            });

            const desired = [];
            const folded = new Set();
            const indents = new Map();
            const template = entries.find((el) => el.tagName === 'A' && el.querySelector('.MuiListItemIcon-root') && el.querySelector('.MuiListItemText-root'));
            let drawn = 0;
            let previous = null;
            const drawnParts = this.nestParts(layout, (part) => part.els.some(isShown));
            // hidden entries of sections that aren't drawn stay in the menu
            drawnParts.forEach((part) => {
                const asEntry = part.section.Nested && !!template;
                const away = !!part.parent && part.parent.folded;
                part.folded = away;
                if (!part.parent) {
                    if (previous && !this.joinsPrevious(part.section, previous)) {
                        desired.push(this.menuPart(list, 'div' + drawn, 'divider'));
                    }
                    previous = part.section;
                }
                if (part.section.Title) {
                    const heading = asEntry ? this.menuNestEntry('nest' + drawn, part.section, template)
                        : this.menuPart(list, 'head' + drawn, 'heading');
                    const foldKey = this.foldKey('user', part.section);
                    const isFolded = !!foldKey && this.isFolded(foldKey, part.section);
                    this.setMenuHeading(heading, part.section, foldKey, isFolded);
                    this.foldMenuEntry(heading, away, away);
                    this.indentMenuPart(heading, part.indent);
                    part.folded = away || isFolded;
                    desired.push(heading);
                }
                part.els.forEach((el) => {
                    indents.set(el, part.inner);
                    if (part.folded) {
                        folded.add(el);
                    }
                });
                desired.push(...part.els);
                drawn++;
            });
            entries.forEach((el) => {
                this.foldMenuEntry(el, folded.has(el), folded.has(el) || !isShown(el));
                this.indentMenuPart(el, indents.get(el) || 0);
            });
            // Whatever is left (hidden entries, Jellyfin's own dividers)
            children.forEach((el) => {
                if (desired.indexOf(el) !== -1) {
                    return;
                }
                if (el.classList.contains('customTabsMenuHeading') || el.classList.contains('customTabsMenuDivider')) {
                    // a heading or divider of ours that the layout no longer uses
                    el.remove();
                } else {
                    if (this.isMenuDivider(el)) {
                        el.classList.add('customTabsMenuHidden');
                    }
                    desired.push(el);
                }
            });

            const current = Array.from(list.children);
            const same = current.length === desired.length && current.every((el, i) => el === desired[i]);
            if (!same) {
                this.noteUserMenuChange();
                // Move only what is out of place
                desired.forEach((el, i) => {
                    if (list.children[i] !== el) {
                        list.insertBefore(el, list.children[i] || null);
                    }
                });
            }
        },

        // Another plugin may insist on its own place or name for an entry.
        // Answering each of its changes with ours would go on forever and
        // swallow clicks, so after many changes in a short time the menu is
        // left alone for a while.
        userMenuChanges: [],
        userMenuPausedUntil: 0,

        noteUserMenuChange: function() {
            const now = Date.now();
            this.userMenuChanges = this.userMenuChanges.filter((at) => now - at < 2000);
            this.userMenuChanges.push(now);
            if (this.userMenuChanges.length > 20) {
                this.userMenuChanges = [];
                this.userMenuPausedUntil = now + 60000;
                console.warn('CustomTabs: something else keeps changing the user menu, leaving it alone for a minute');
            }
        },

        userMenuPaused: function() {
            return Date.now() < this.userMenuPausedUntil;
        },

        // Entries seen in the same group as the Dashboard link (the
        // administrator-only part of the menu), from what was recorded
        adminMenuKeys: function() {
            try {
                const seen = JSON.parse(window.localStorage.getItem('customTabs.userMenu') || 'null');
                const group = ((seen && seen.sections) || []).find((section) => section.some((e) => e.key === 'stock:dashboard'));
                return group ? group.map((e) => e.key) : [];
            } catch (e) {
                return [];
            }
        },

        // Dividers and headings are ours; one per position, reused
        menuPart: function(list, id, kind) {
            let part = this.menuParts[id];
            if (!part) {
                if (kind === 'divider') {
                    const native = Array.from(list.children).find((el) => this.isMenuDivider(el) && !el.classList.contains('customTabsMenuDivider'));
                    part = native ? native.cloneNode(true) : document.createElement('li');
                    part.classList.remove('customTabsMenuHidden');
                    part.classList.add('customTabsMenuDivider');
                    if (!native) {
                        part.setAttribute('role', 'separator');
                        part.style.cssText = 'height:0;margin:8px 0;border-bottom:1px solid rgba(128,128,128,.35);list-style:none;';
                    }
                } else {
                    part = document.createElement('li');
                    part.className = 'customTabsMenuHeading';
                    part.setAttribute('role', 'presentation');
                    part.style.cssText = 'padding:8px 16px 2px;font-size:.75rem;letter-spacing:.04em;text-transform:uppercase;opacity:.65;pointer-events:none;list-style:none;';
                }
                this.menuParts[id] = part;
            }
            return part;
        },

        // The entry that a nested section opens from, drawn like the others
        menuNestEntry: function(id, section, template) {
            const sig = JSON.stringify([section.Title, section.Icon, section.ImageUrl, section.TintImage]);
            let part = this.menuParts[id];
            if (!part || part.dataset.ctLook !== sig) {
                part = document.createElement('li');
                part.className = Array.from(template.classList).filter((c) => /^(MuiMenuItem|MuiButtonBase|css-)/.test(c)).join(' ')
                    + ' customTabsMenuHeading customTabsMenuNest';
                part.dataset.ctLook = sig;
                const box = template.querySelector('.MuiListItemIcon-root').cloneNode(false);
                const icon = this.buildTabIcon({ Icon: section.Icon || 'folder', ImageUrl: section.ImageUrl, TintImage: section.TintImage });
                if (icon) {
                    icon.classList.add('customTabsMenuIcon');
                    box.appendChild(icon);
                }
                const text = template.querySelector('.MuiListItemText-root').cloneNode(true);
                (text.querySelector('.MuiTypography-root') || text).textContent = section.Title;
                part.append(box, text);
                this.menuParts[id] = part;
            }
            return part;
        },

        // The heading of a section, which folds it when foldKey is given
        setMenuHeading: function(heading, section, foldKey, folded) {
            const title = section.Title;
            const sig = JSON.stringify([title, foldKey, folded, section.StartCollapsed]);
            if (heading.dataset.ctSig === sig) {
                return;
            }
            heading.dataset.ctSig = sig;
            if (heading.classList.contains('customTabsMenuNest')) {
                heading.querySelectorAll('.customTabsFoldArrow').forEach((arrow) => arrow.remove());
            } else {
                heading.textContent = title;
            }
            heading.classList.toggle('customTabsFoldHead', !!foldKey);
            heading.classList.toggle('customTabsFoldClosed', folded);
            heading.style.pointerEvents = foldKey ? 'auto' : 'none';
            if (!foldKey) {
                heading.setAttribute('role', 'presentation');
                heading.removeAttribute('tabindex');
                heading.removeAttribute('aria-expanded');
                heading.onclick = heading.onkeydown = null;
                return;
            }
            // The menu's arrow keys stop at whatever has a tabindex
            heading.setAttribute('role', 'menuitem');
            heading.setAttribute('tabindex', '-1');
            heading.setAttribute('aria-expanded', String(!folded));
            heading.appendChild(this.foldArrow());
            heading.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.setFolded(foldKey, section, !folded);
                this.ensureUserMenuLayout();
            };
            heading.onkeydown = (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    heading.onclick(e);
                }
            };
        },

        // The menu's arrow keys get stuck on an entry that can't be seen,
        // unless it says that it is disabled
        foldMenuEntry: function(el, folded, skip) {
            if (el.classList.contains('customTabsMenuFolded') !== folded) {
                el.classList.toggle('customTabsMenuFolded', folded);
            }
            if (skip && !el.hasAttribute('aria-disabled')) {
                el.setAttribute('aria-disabled', 'true');
                el.dataset.ctSkip = '1';
            } else if (!skip && el.dataset.ctSkip) {
                el.removeAttribute('aria-disabled');
                delete el.dataset.ctSkip;
            }
        },

        // Puts back the original name or icon once it isn't changed any more
        undoMenuEntryLook: function(el, o) {
            if (el.dataset.ctMenuTitle && !(o && o.Title)) {
                const target = el.querySelector('.MuiListItemText-root .MuiTypography-root') || el.querySelector('.MuiListItemText-root');
                if (target && el.dataset.ctMenuLabel) {
                    target.textContent = el.dataset.ctMenuShown || el.dataset.ctMenuLabel;
                }
                delete el.dataset.ctMenuTitle;
            }
            const icon = el.querySelector('.customTabsMenuIcon');
            if (icon && !(o && (o.Icon || o.ImageUrl))) {
                Array.from(icon.parentElement.children).forEach((child) => child.classList.remove('customTabsHidden'));
                icon.remove();
            }
        },

        applyMenuEntryLook: function(el, o) {
            if (o.Title) {
                const target = el.querySelector('.MuiListItemText-root .MuiTypography-root') || el.querySelector('.MuiListItemText-root');
                if (target && target.textContent !== o.Title) {
                    this.noteUserMenuChange();
                    target.textContent = o.Title;
                }
                el.dataset.ctMenuTitle = o.Title;
            }
            if (!o.Icon && !o.ImageUrl) {
                return;
            }
            const box = el.querySelector('.MuiListItemIcon-root');
            if (!box) {
                return;
            }
            const sig = `${o.ImageUrl}|${o.Icon}|${o.TintImage ? 't' : ''}`;
            const existing = box.querySelector('.customTabsMenuIcon');
            if (existing && existing.dataset.ctSig === sig) {
                return;
            }
            const icon = this.buildTabIcon({ Icon: o.Icon, ImageUrl: o.ImageUrl, TintImage: o.TintImage });
            if (!icon) {
                return;
            }
            icon.classList.add('customTabsMenuIcon');
            icon.dataset.ctSig = sig;
            if (icon.classList.contains('material-icons')) {
                icon.style.cssText = 'font-size:1.5rem;width:1em;height:1em;line-height:1;overflow:hidden;display:inline-block;';
            }
            Array.from(box.children).forEach((child) => {
                if (child !== existing) {
                    child.classList.add('customTabsHidden');
                }
            });
            if (existing) {
                existing.replaceWith(icon);
            } else {
                box.appendChild(icon);
            }
        },

        // Adds the administrator's own links (cloned from a plain entry, like
        // this plugin's settings link) and removes ones that are gone
        syncCustomMenuEntries: function(list, settings, isAdmin) {
            const wanted = (settings.Items || []).filter((i) => i.Key.indexOf('custom:') === 0 && i.Url && (isAdmin || !i.AdminOnly));
            const ids = wanted.map((i) => i.Key.substring('custom:'.length).replace(/[^a-z0-9]/g, ''));
            Array.from(list.querySelectorAll('[data-ct-custom-id]')).forEach((el) => {
                if (ids.indexOf(el.dataset.ctCustomId) === -1) {
                    el.remove();
                }
            });
            wanted.forEach((item) => {
                const id = item.Key.substring('custom:'.length);
                const href = this.safeMenuUrl(item.Url);
                let el = list.querySelector('[data-ct-custom-id="' + id.replace(/[^a-z0-9]/g, '') + '"]');
                if (!el) {
                    const template = Array.from(list.children).find((c) => this.isMenuEntry(c) && c.tagName === 'A' && !c.dataset.ctCustomId && c.querySelector('.MuiListItemIcon-root'));
                    if (!template) {
                        return;
                    }
                    el = template.cloneNode(true);
                    el.classList.remove('Mui-focusVisible', 'Mui-selected', 'customTabsSettingsLink', 'customTabsMenuHidden', 'customTabsMenuDup');
                    this.indentMenuPart(el, 0);
                    this.foldMenuEntry(el, false, false);
                    ['id', 'data-ct-menu-key', 'data-ct-menu-label'].forEach((a) => el.removeAttribute(a));
                    el.dataset.ctCustomId = id.replace(/[^a-z0-9]/g, '');
                    el.setAttribute('tabindex', '-1');
                    const iconBox = el.querySelector('.MuiListItemIcon-root');
                    iconBox.replaceChildren();
                    const text = el.querySelector('.MuiListItemText-root .MuiTypography-root') || el.querySelector('.MuiListItemText-root');
                    text.textContent = item.Title || item.Url;
                    el.addEventListener('click', () => {
                        const backdrop = document.querySelector('#app-user-menu .MuiBackdrop-root');
                        if (backdrop) {
                            backdrop.click();
                        }
                    });
                    list.appendChild(el);
                }
                if (el.getAttribute('href') !== href) {
                    el.setAttribute('href', href);
                }
                if (item.NewTab) {
                    el.setAttribute('target', '_blank');
                    el.setAttribute('rel', 'noopener noreferrer');
                } else {
                    el.removeAttribute('target');
                    el.removeAttribute('rel');
                }
                // Default icon for a link with none
                if (!item.Icon && !item.ImageUrl) {
                    item = Object.assign({}, item, { Icon: 'link' });
                }
                this.applyMenuEntryLook(el, item);
            });
        },

        // The menu's sections and entries as other plugins make them, kept in
        // this browser for the settings page to list
        recordUserMenu: function(children) {
            const sections = [];
            let current = [];
            children.forEach((el) => {
                if (this.isMenuDivider(el)) {
                    if (current.length) {
                        sections.push(current);
                        current = [];
                    }
                } else if (this.isMenuEntry(el) && !el.dataset.ctCustomId && !el.classList.contains('customTabsMenuDup')) {
                    const key = this.menuEntryKey(el);
                    if (!current.some((e) => e.key === key)) {
                        current.push({ key: key, label: el.dataset.ctMenuLabel });
                    }
                }
            });
            if (current.length) {
                sections.push(current);
            }
            if (!sections.length) {
                return;
            }
            try {
                // Other plugins add their entries after Jellyfin draws the
                // menu, so one look may miss some: keep what was seen before
                // and add what is new next to its neighbours
                let known = [];
                try {
                    const old = JSON.parse(window.localStorage.getItem('customTabs.userMenu') || 'null');
                    known = old && Array.isArray(old.sections) ? old.sections : [];
                } catch (e) {
                    known = [];
                }
                const find = (key) => {
                    for (let s = 0; s < known.length; s++) {
                        const i = known[s].findIndex((e) => e.key === key);
                        if (i !== -1) {
                            return [s, i];
                        }
                    }
                    return null;
                };
                sections.forEach((section) => {
                    section.forEach((entry, n) => {
                        if (find(entry.key)) {
                            return;
                        }
                        let at = null;
                        for (let j = n - 1; j >= 0 && !at; j--) {
                            const hit = find(section[j].key);
                            at = hit && [hit[0], hit[1] + 1];
                        }
                        for (let j = n + 1; j < section.length && !at; j++) {
                            at = find(section[j].key);
                        }
                        if (at) {
                            known[at[0]].splice(at[1], 0, entry);
                        } else {
                            known.push([entry]);
                        }
                    });
                });
                const json = JSON.stringify({ sections: known });
                if (window.localStorage.getItem('customTabs.userMenu') !== json) {
                    window.localStorage.setItem('customTabs.userMenu', json);
                }
            } catch (e) {
                // storage blocked: the settings page lists what it can
            }
        },

        // ---- Left (side) menu ------------------------------------------
        // Three things draw a left menu: Jellyfin's newer layout (a React
        // drawer), KefinTweaks' desktop menu button (its own drawer, new each
        // time it opens) and the classic layout. Each has its entries in
        // several lists, and other plugins keep adding to those. So the edited
        // menu is a list of our own, shown in place of the original ones, which
        // stay where they are, out of sight and up to date. A click on one of
        // our entries clicks the original.
        leftMenu: null,
        leftMenuVersion: 0,
        leftMenuStates: new WeakMap(),

        ensureLeftMenus: function() {
            document.querySelectorAll('.MuiDrawer-paper, .mainDrawer-scrollContainer').forEach((paper) => {
                const classic = !paper.classList.contains('MuiDrawer-paper');
                let box = paper;
                if (!classic) {
                    const list = paper.querySelector('ul.MuiList-root');
                    box = list && list.parentElement;
                }
                if (!box) {
                    return;
                }
                let state = this.leftMenuStates.get(box);
                if (!state) {
                    state = { box: box, paper: paper, classic: classic, rows: [] };
                    this.leftMenuStates.set(box, state);
                    const observer = new MutationObserver((records) => {
                        if (records.some((r) => !state.root || !state.root.contains(r.target))) {
                            this.syncLeftMenu(state);
                        }
                    });
                    observer.observe(box, {
                        childList: true, subtree: true, characterData: true,
                        attributes: true, attributeFilter: ['class', 'href', 'target', 'style', 'hidden']
                    });
                    if (!classic && paper !== box) {
                        // The phone drawer stays in the page while it is closed;
                        // opening it only changes its style (observing the same
                        // element again would replace the options above)
                        observer.observe(paper, { attributes: true, attributeFilter: ['style'] });
                    }
                    this.syncLeftMenu(state);
                } else if (state.version !== this.leftMenuVersion || (state.root && state.root.parentElement !== box)) {
                    this.syncLeftMenu(state);
                }
            });
        },

        // Only the menu of the normal pages; the Dashboard has its own drawer
        isAppMenu: function(state) {
            // (the newer layout keeps the classic one's menu in the page, unused)
            return state.classic ? !document.querySelector('.MuiAppBar-root') : (!!state.box.querySelector('a[href="#/home"]')
                && !state.box.querySelector('a[href^="#/dashboard"]'));
        },

        // The Dashboard's own menu, edited the same way. Its entries are known
        // by their address, so the language doesn't matter.
        dashboardMenu: null,

        isDashboardMenu: function(state) {
            return !state.classic && !!state.box.querySelector('ul[aria-labelledby="plugins-subheader"]');
        },

        dashboardSources: function(state) {
            const catalog = this.catalogLinks(state.box.querySelector('ul[aria-labelledby="plugins-subheader"]'));
            const lists = Array.from(state.box.children).filter((el) => el.matches('ul.MuiList-root'));
            return lists.flatMap((list) => {
                const group = (list.getAttribute('aria-labelledby') || '').replace(/-subheader$/, '');
                return Array.from(list.querySelectorAll('a, [role="button"]'))
                    .filter((link) => !link.closest('.customTabsDashGroup, .MuiCollapse-root') && catalog.indexOf(link) === -1)
                    .map((link) => {
                        if (link.querySelector('h6')) {
                            return { link: link, key: 'stock:server name', label: 'Server name and version', group: '', server: true };
                        }
                        const label = this.leftMenuLabel(link);
                        const href = link.getAttribute('href');
                        if (href !== null) {
                            return { link: link, key: 'stock:' + this.dashboardKey(href), label: label, group: group };
                        }
                        // Jellyfin's own entries that open (Libraries, Playback) have
                        // no address; their pages are only there while they are open
                        const icon = link.querySelector('.MuiListItemIcon-root [data-testid]');
                        const after = (link.closest('li') || link).nextElementSibling;
                        return {
                            link: link, key: 'stock:opens ' + (icon ? icon.getAttribute('data-testid') : label).toLowerCase(), label: label, group: group,
                            inner: after && after.matches('.MuiCollapse-root') ? Array.from(after.querySelectorAll('a')) : []
                        };
                    }).filter((source) => source.label);
            });
        },

        dashboardKey: function(href) {
            try {
                href = decodeURIComponent(href);
            } catch (e) {
                // a stray % in it: as it is
            }
            return href.replace(/^#/, '').toLowerCase();
        },

        // What the menu holds, for the settings page: a list per section, with
        // the sections' names. A plugin's page that is no longer there is kept
        // as gone, so it has its place again if it comes back.
        recordDashboardMenu: function(state, sources) {
            try {
                const stored = window.localStorage.getItem('customTabs.dashboardMenu');
                let old = null;
                try {
                    old = JSON.parse(stored || 'null');
                } catch (e) {
                    // nothing kept yet
                }
                const list = state.box.querySelector('ul[aria-labelledby="plugins-subheader"]');
                const loaded = !!list.querySelector('a[href*="configurationpage"]');
                const ids = Array.from(new Set(sources.map((s) => s.group)));
                const sections = ids.map((id) => sources.filter((s) => s.group === id).map((s) => ({ key: s.key, label: s.label })));
                const here = new Set(sources.map((s) => s.key));
                ((old && Array.isArray(old.sections)) ? old.sections : []).forEach((section, i) => section.forEach((e) => {
                    if (!here.has(e.key)) {
                        const at = ids.indexOf(old.ids[i]);
                        here.add(e.key);
                        sections[at === -1 ? sections.length - 1 : at].push(Object.assign({}, e, { gone: loaded || e.gone || undefined }));
                    }
                }));
                const json = JSON.stringify({
                    ids: ids,
                    titles: ids.map((id) => {
                        const title = id && document.getElementById(id + '-subheader');
                        return title ? title.textContent.trim() : '';
                    }),
                    sections: sections,
                    catalog: loaded ? this.catalogLinks(list).length > 0 : !!(old && old.catalog)
                });
                if (json !== stored) {
                    window.localStorage.setItem('customTabs.dashboardMenu', json);
                    // The settings page can be open before the menu is complete
                    window.dispatchEvent(new CustomEvent('customTabsDashboardMenu'));
                }
            } catch (e) {
                // storage blocked: the settings page can't list them
            }
        },

        leftMenuLabel: function(link) {
            const text = link.querySelector('.MuiListItemText-primary, .navMenuOptionText');
            if (text) {
                return text.textContent.replace(/\s+/g, ' ').trim();
            }
            const copy = link.cloneNode(true);
            copy.querySelectorAll('.material-icons, svg').forEach((icon) => icon.remove());
            return (copy.textContent.replace(/\s+/g, ' ').trim() || link.getAttribute('aria-label') || '').trim();
        },

        leftMenuGroup: function(link, label) {
            const href = link.getAttribute('href') || '';
            const inside = (selector) => !!link.closest(selector);
            if (/^#\/(dashboard|metadata|configurationpage)/.test(href) || label.toLowerCase() === 'kefintweaks'
                || inside('.adminMenuOptions')) {
                return 'admin';
            }
            if (inside('.userMenuOptions')) {
                return 'account';
            }
            if (inside('.pluginMenuOptions') || inside('.jellyfinEnhancedSection')) {
                return 'more';
            }
            const list = link.closest('ul');
            if (inside('.libraryMenuOptions') || /[?&]topParentId=/i.test(href)
                || (list && list.querySelector('.MuiListSubheader-root'))) {
                return 'libraries';
            }
            if (/^#\/(home(\?tab=1)?)?$/.test(href)) {
                return 'main';
            }
            return 'links';
        },

        // The entries of the original menu, in order
        leftMenuSources: function(state) {
            return Array.from(state.box.querySelectorAll('a, button, [role="button"]')).filter((link) => {
                const outer = link.parentElement.closest('a, button, [role="button"]');
                return !(state.root && state.root.contains(link)) && !link.closest('.customTabsLeftMenu, [data-menu-heading]')
                    && !(outer && state.box.contains(outer));
            }).map((link) => {
                const row = link.closest('li') || link;
                if (link.querySelector('h6')) {
                    return { link: link, key: 'stock:server name', label: 'Server name and version', group: 'main', server: true };
                }
                // A tab renamed under Tab order keeps the key of its own name
                let label = this.leftMenuLabel(link);
                if (row.dataset.ctLabel !== undefined) {
                    const stock = this.stockLabel(row);
                    const override = this.tabOverrides && this.tabOverrides['stock:' + stock];
                    if (override && override.Title && override.Title.trim() === label) {
                        label = stock.replace(/(^|\s)\S/g, (c) => c.toUpperCase());
                    }
                }
                label = label.replace(/\s*\([^)]*\)\s*$/, '');
                // Another plugin can ask for a section of its own for its links
                const marked = link.closest('[data-menu-section]');
                const section = marked ? marked.getAttribute('data-menu-section').replace(/\s+/g, ' ').trim().slice(0, 60) : '';
                const titled = section && link.closest('[data-menu-title]');
                const title = (titled && titled.getAttribute('data-menu-title').replace(/\s+/g, ' ').trim().slice(0, 60)) || section;
                const nested = !!section && !!link.closest('[data-menu-nested]');
                const insideFrom = section && link.closest('[data-menu-inside]');
                const inside = insideFrom ? insideFrom.getAttribute('data-menu-inside').replace(/\s+/g, ' ').trim().slice(0, 60) : '';
                const iconFrom = nested && link.closest('[data-menu-icon]');
                const icon = iconFrom && /^[a-z0-9_]{1,64}$/.test(iconFrom.getAttribute('data-menu-icon')) ? iconFrom.getAttribute('data-menu-icon') : '';
                return label && {
                    link: link, key: 'stock:' + label.toLowerCase(), label: label,
                    group: section ? 'links' : this.leftMenuGroup(link, label), section: section, title: title, nested: nested, icon: icon, inside: inside,
                    folded: nested && !!link.closest('[data-menu-folded]')
                };
            }).filter((source) => {
                if (!source) {
                    return false;
                }
                // Entries switched off elsewhere (Tab order, custom CSS) stay off
                for (let el = source.link; el && el !== state.box && el.parentElement !== state.box; el = el.parentElement) {
                    if (getComputedStyle(el).display === 'none') {
                        return false;
                    }
                }
                return true;
            });
        },

        undoLeftMenu: function(state) {
            if (state.root) {
                state.root.remove();
                state.root = null;
            }
            state.sig = null;
            state.rows = [];
            // (removing a class that isn't there counts as a change too)
            if (state.box.classList.contains('customTabsLeftEdited')) {
                state.box.classList.remove('customTabsLeftEdited');
            }
        },

        syncLeftMenu: function(state) {
            state.version = this.leftMenuVersion;
            const dash = this.isDashboardMenu(state);
            if (state.dash !== dash) {
                this.undoLeftMenu(state);
                state.dash = dash;
            }
            const settings = dash ? this.dashboardMenu : this.leftMenu;
            const on = settings && settings.Enabled && settings.Sections.some((s) => s.Keys.length);
            if (!this.isAuthenticated() || !(dash ? this.dashboardGroup : this.isAppMenu(state))) {
                this.undoLeftMenu(state);
                return;
            }
            try {
                const sources = dash ? this.dashboardSources(state) : this.leftMenuSources(state);
                if (dash) {
                    this.recordDashboardMenu(state, sources);
                } else {
                    this.recordLeftMenu(sources);
                }
                if (!on || !sources.length) {
                    this.undoLeftMenu(state);
                    return;
                }
                const sig = this.leftMenuVersion + sources.map((s) => s.group + [s.link].concat(s.inner || []).map((el) => el.outerHTML).join('')
                    .replace(/\s?\bMui-(selected|focusVisible)\b|\saria-current="[^"]*"/g, '')).join('\n');
                if (state.sig !== sig || !state.root) {
                    this.drawLeftMenu(state, settings, sources);
                    state.sig = sig;
                }
                if (state.root.parentElement !== state.box) {
                    state.box.appendChild(state.root);
                }
                if (!state.box.classList.contains('customTabsLeftEdited')) {
                    state.box.classList.add('customTabsLeftEdited');
                }
                state.rows.forEach((row) => {
                    ['Mui-selected', 'navMenuOption-selected'].forEach((name) => {
                        const selected = row.source ? row.source.classList.contains(name)
                            : name === 'Mui-selected' && !state.classic && row.link.getAttribute('href') === window.location.hash;
                        if (row.link.classList.contains(name) !== selected) {
                            row.link.classList.toggle(name, selected);
                        }
                    });
                });
            } catch (e) {
                console.error('CustomTabs: could not draw the left menu, showing the original', e);
                this.undoLeftMenu(state);
            } finally {
                if (dash) {
                    this.ensureDashboardGroup();
                }
            }
        },

        // Which entries go where: [{ section, entries: [{source} or {item}] }]
        arrangeLeftMenu: function(settings, sources, dash) {
            const items = {};
            settings.Items.forEach((i) => { items[i.Key] = i; });

            const byKey = {};
            sources.forEach((source) => {
                // a library may share its name with a link; that isn't a duplicate
                const same = (byKey[source.key] = byKey[source.key] || []);
                const kind = source.group === 'libraries';
                const at = same.findIndex((s) => (s.group === 'libraries') === kind);
                if (settings.RemoveDuplicates && at !== -1) {
                    // a custom tab wins, otherwise the first one
                    if (/^customTabDrawerButton_/.test(source.link.id) && !/^customTabDrawerButton_/.test(same[at].link.id)) {
                        same[at] = source;
                    }
                    return;
                }
                same.push(source);
            });

            const layout = settings.Sections.map((section) => ({ section: section, entries: [] }));
            const done = new Set();
            layout.forEach((part) => part.section.Keys.forEach((key) => {
                if (done.has(key)) {
                    return;
                }
                done.add(key);
                if (key.indexOf('custom:') === 0) {
                    if (items[key] && items[key].Url) {
                        part.entries.push({ key: key, item: items[key] });
                    }
                    return;
                }
                (byKey[key] || []).forEach((source) => part.entries.push({ key: key, source: source, item: items[key] }));
            }));

            // Entries no section lists (a new library or plugin): with others
            // of their kind, otherwise at the end of the last section that
            // isn't for administrators
            const has = (part, group) => part.entries.some((e) => e.source && e.source.group === group && !e.source.section);
            const ends = layout.filter((part) => !part.section.Level).reverse();
            const last = ends.find((part) => !has(part, 'admin') && !has(part, 'account')) || ends[0] || layout[layout.length - 1];
            const homes = {};
            // The Dashboard's plugin pages that are new go with its Plugins page,
            // and so does the catalog's item, which is always the last one there
            const plugins = layout.find((part) => part.section.Keys.indexOf('stock:/dashboard/plugins') !== -1);
            if (dash) {
                homes.plugins = plugins;
                (plugins || last).catalog = true;
            }
            Object.keys(byKey).filter((key) => !done.has(key)).forEach((key) => byKey[key].forEach((source) => {
                if (source.section) {
                    this.markedLeftSection(layout, source).entries.push({ key: key, source: source, item: items[key] });
                    return;
                }
                const home = homes[source.group] = homes[source.group]
                    || layout.slice().reverse().find((part) => has(part, source.group)) || last;
                home.entries[source.server ? 'unshift' : 'push']({ key: key, source: source, item: items[key] });
            }));

            this.followMarks(layout);
            layout.forEach((part) => {
                part.entries = part.entries.filter((e) => !(e.item && e.item.Hidden));
            });
            return this.nestParts(layout, (part) => part.entries.length > 0 || !!part.catalog);
        },

        // A section with only the links another plugin asked to have together
        // follows that plugin: its name, icon and folding are set there. The
        // administrator chooses its place and the order of its entries. Links
        // spread over sections: only the one with most of them follows.
        followMarks: function(layout) {
            const marked = (part, name) => part.entries.filter((e) => e.source && e.source.section === name);
            new Set(layout.flatMap((part) => part.entries.map((e) => (e.source && e.source.section) || ''))).forEach((name) => {
                if (!name) {
                    return;
                }
                const most = Math.max(...layout.map((part) => marked(part, name).length));
                const part = layout.find((p) => marked(p, name).length === most);
                if (part.entries.length === most) {
                    const source = part.entries[0].source;
                    part.section = Object.assign({}, part.section, {
                        Title: source.title, Collapsible: true, StartCollapsed: !!source.folded, Nested: source.nested, Icon: source.icon, ImageUrl: '', TintImage: false
                    });
                }
            });
        },

        // Where links go that ask for a section of their own: with the others
        // that asked for it, in a section with that heading, or in a new one
        // in front of the account and administrator entries. A nested one is an
        // entry itself, and goes below Home and Favorites. One that asks to be
        // inside another section (data-menu-inside) starts there. "Libraries"
        // is the section with the libraries, whatever its name is.
        markedLeftSection: function(layout, source) {
            const title = source.title;
            const found = layout.find((part) => part.entries.some((e) => e.source && e.source.section === source.section))
                || layout.find((part) => [title, source.section].some((name) => part.section.Title.trim().toLowerCase() === name.toLowerCase()));
            if (found) {
                return found;
            }
            const part = {
                section: { Id: 'added ' + source.section.toLowerCase(), Title: title, Collapsible: true, StartCollapsed: !!source.folded, Nested: source.nested, Icon: source.icon, ImageUrl: '', Keys: [] },
                entries: []
            };
            if (source.inside) {
                const libraries = (p) => p.entries.filter((e) => e.source && e.source.group === 'libraries' && !e.source.section).length;
                const most = Math.max(0, ...layout.map(libraries));
                let into = layout.findIndex((p) => p.section.Title.trim().toLowerCase() === source.inside.toLowerCase());
                if (into === -1 && most && source.inside.toLowerCase() === 'libraries') {
                    into = layout.findIndex((p) => libraries(p) === most);
                }
                if (into !== -1) {
                    // after the sections that are already in there
                    const level = layout[into].section.Level || 0;
                    let end = into + 1;
                    while (layout[end] && (layout[end].section.Level || 0) > level) {
                        end++;
                    }
                    part.section.Level = Math.min(level + 1, 2);
                    layout.splice(end, 0, part);
                    return part;
                }
            }
            const main = source.nested ? layout.findIndex((p) => p.entries.some((e) => e.source && e.source.group === 'main' && !e.source.server)) : -1;
            let at = main !== -1 ? main + 1 : layout.findIndex((p) => p.entries.some((e) => e.source && /^(admin|account)$/.test(e.source.group)));
            // never between a section and the ones inside it
            while (at > 0 && layout[at] && layout[at].section.Level) {
                at += main !== -1 ? 1 : -1;
            }
            layout.splice(at === -1 ? layout.length : at, 0, part);
            return part;
        },

        drawLeftMenu: function(state, settings, sources) {
            this.ensureIconStyles();
            const layout = this.arrangeLeftMenu(settings, sources, state.dash);
            const template = sources.find((s) => !s.server && s.link.tagName === 'A'
                && (state.classic || s.link.querySelector('.MuiListItemIcon-root')));
            const find = (selector) => Array.from(state.box.querySelectorAll(selector)).find((el) => !el.closest('.customTabsLeftMenu'));
            const list = (state.dash && find('ul[aria-labelledby="plugins-subheader"]')) || find('ul.MuiList-root');
            const focused = state.rows.find((row) => row.link === document.activeElement);
            const divider = find('hr.MuiDivider-root');
            const subheader = find('.MuiListSubheader-root');

            if (!state.root) {
                state.root = document.createElement('div');
                state.root.className = 'customTabsLeftMenu' + (state.dash ? ' customTabsDashMenu' : '');
                state.root.addEventListener('click', (e) => this.leftMenuClick(state, e), true);
            }
            state.rows = [];
            const parts = [];
            let previous = null;
            layout.forEach((part) => {
                const joined = !!previous && !part.parent && this.joinsPrevious(part.section, previous);
                if (previous && !part.parent && !joined && (!(state.classic || state.dash) || !part.section.Title)) {
                    const line = document.createElement('div');
                    line.className = divider ? divider.className.replace(/\bcustomTabs\S+/g, '') : '';
                    line.classList.add('customTabsLeftDivider');
                    line.setAttribute('role', 'separator');
                    parts.push(line);
                }
                const group = document.createElement(state.classic ? 'div' : 'ul');
                group.className = state.classic ? '' : 'MuiList-root MuiList-padding ' + (list ? Array.from(list.classList).filter((c) => /^css-/.test(c)).join(' ') : '');
                if (part.parent && !state.classic) {
                    group.style.paddingBlock = '0';
                } else if (joined && !state.classic) {
                    parts[parts.length - 1].style.paddingBottom = '0';
                    group.style.paddingTop = '0';
                } else if (state.dash && !parts.length && part.entries[0] && part.entries[0].source && part.entries[0].source.server) {
                    group.style.paddingBlock = '0';
                }
                const nest = part.section.Nested && this.leftNestRow(state, part.section, template);
                if (nest) {
                    group.classList.add('customTabsNested');
                    this.foldLeftNest(group, nest, part.section, state.dash);
                } else if (part.section.Title) {
                    const heading = document.createElement(state.classic ? 'h3' : 'li');
                    heading.className = state.classic ? 'sidebarHeader'
                        : 'customTabsLeftHeading ' + (subheader ? subheader.className : 'customTabsLeftHeadingPlain');
                    const foldKey = this.foldKey(state.dash ? 'dash' : 'left', part.section);
                    if (foldKey) {
                        this.foldLeftHeading(group, heading, part.section, foldKey);
                    } else {
                        heading.textContent = part.section.Title;
                        group.appendChild(heading);
                    }
                    if (!state.classic) {
                        group.classList.add('MuiList-subheader');
                        group.style.paddingTop = '0';
                    }
                }
                if (group.firstElementChild) {
                    this.indentMenuPart(group.firstElementChild, part.indent);
                }
                part.entries.forEach((entry) => {
                    const row = this.leftMenuRow(state, entry, template);
                    if (row) {
                        this.indentMenuPart(row, part.inner);
                        group.appendChild(row);
                    }
                    ((entry.source && entry.source.inner) || []).forEach((link) => {
                        const inner = this.leftMenuRow(state, { key: 'stock:' + this.dashboardKey(link.getAttribute('href') || ''), source: { link: link }, inner: true }, template);
                        this.indentMenuPart(inner, part.inner + 1);
                        group.appendChild(inner);
                    });
                });
                if (part.catalog) {
                    const place = document.createElement('li');
                    place.className = 'customTabsCatalogPlace';
                    place.hidden = true;
                    place.dataset.ctIndent = part.inner ? part.inner * 16 + 'px' : '';
                    group.appendChild(place);
                }
                part.group = group;
                if (part.parent) {
                    // inside the other one, so it folds with it
                    const box = document.createElement(state.classic ? 'div' : 'li');
                    box.className = 'customTabsInside';
                    box.appendChild(group);
                    part.parent.group.appendChild(box);
                    return;
                }
                previous = part.section;
                parts.push(group);
            });
            const top = state.paper.scrollTop;
            state.root.replaceChildren(...parts);
            if (state.paper.scrollTop !== top) {
                state.paper.scrollTop = top;
            }
            const again = focused && state.rows.find((row) => row.key === focused.key);
            if (again) {
                again.link.focus({ preventScroll: true });
            }
        },

        // A heading that folds its section. The same menu can be in the page
        // twice (phone drawer, KefinTweaks' drawer), so all of them follow.
        foldLeftHeading: function(group, heading, section, foldKey) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'customTabsFoldButton';
            const title = document.createElement('span');
            title.textContent = section.Title;
            button.append(title, this.foldArrow());
            heading.appendChild(button);
            this.foldLeftGroup(group, heading, button, section, foldKey);
        },

        // The entry that a nested section opens from, drawn like the others
        leftNestRow: function(state, section, template) {
            const item = { Title: section.Title, Url: '#', Icon: section.Icon || 'folder', ImageUrl: section.ImageUrl, TintImage: section.TintImage };
            const row = this.leftMenuRow(state, { key: '', item: item }, template);
            if (row) {
                // it opens the list, it goes nowhere
                state.rows.pop();
            }
            return row;
        },

        foldLeftNest: function(group, row, section, dash) {
            const button = row.matches('a') ? row : row.querySelector('a');
            button.removeAttribute('href');
            button.setAttribute('role', 'button');
            button.setAttribute('tabindex', '0');
            button.classList.add('customTabsNestButton');
            button.appendChild(this.foldArrow());
            this.foldLeftGroup(group, row, button, section, this.foldKey(dash ? 'dash' : 'left', section));
        },

        foldLeftGroup: function(group, heading, button, section, foldKey) {
            heading.classList.add('customTabsFoldHead');
            group.appendChild(heading);
            group.dataset.ctFold = foldKey;
            const show = (el, folded) => {
                el.classList.toggle('customTabsFoldClosed', folded);
                el.querySelector('[aria-expanded]').setAttribute('aria-expanded', String(!folded));
            };
            button.setAttribute('aria-expanded', 'true');
            show(group, this.isFolded(foldKey, section));
            button.addEventListener('click', (e) => {
                // Jellyfin's phone menu closes on any click or key inside it
                e.preventDefault();
                e.stopPropagation();
                const folded = !group.classList.contains('customTabsFoldClosed');
                this.setFolded(foldKey, section, folded);
                show(group, folded);
                document.querySelectorAll('.customTabsLeftMenu [data-ct-fold]').forEach((el) => {
                    if (el.dataset.ctFold === foldKey) {
                        show(el, folded);
                    }
                });
            });
            button.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.stopPropagation();
                    if (button.tagName !== 'BUTTON') {
                        e.preventDefault();
                        button.click();
                    }
                }
            });
        },

        // A copy of an entry without what other plugins find theirs by (ids and
        // data attributes), or they would take the copy for the original
        cleanLeftCopy: function(el) {
            [el].concat(Array.from(el.querySelectorAll('*'))).forEach((node) => {
                Array.from(node.attributes).forEach((attr) => {
                    if (attr.name === 'id' || (/^data-/.test(attr.name) && attr.name !== 'data-testid')) {
                        node.removeAttribute(attr.name);
                    }
                });
            });
            [el].concat(Array.from(el.querySelectorAll('a, button'))).forEach((node) => {
                Array.from(node.classList).forEach((name) => {
                    if (!/^(Mui|css-|emby-button$|navMenuOption|lnkMediaFolder$|show-focus$)/.test(name)
                        || /^Mui-(selected|focusVisible)$/.test(name)) {
                        node.classList.remove(name);
                    }
                });
            });
            el.querySelectorAll('.MuiTouchRipple-root').forEach((ripple) => ripple.remove());
            return el;
        },

        leftMenuRow: function(state, entry, template) {
            const source = entry.source;
            // An entry in another style (Jellyfin Enhanced's in the newer
            // layout) is drawn like the ones around it
            const foreign = source && !entry.inner && !state.classic && !source.link.querySelector('.MuiListItemIcon-root');
            const model = source && !(foreign && template) ? source : template;
            if (!model) {
                return null;
            }
            const row = this.cleanLeftCopy((model.link.closest('li') || model.link).cloneNode(true));
            const link = row.matches('a, button, [role="button"]') ? row : row.querySelector('a, button, [role="button"]');
            const text = link.querySelector('.MuiListItemText-primary, .navMenuOptionText');
            const iconBox = link.querySelector('.MuiListItemIcon-root');
            const item = Object.assign({}, entry.item);
            if (iconBox) {
                // our own changed icons keep their originals next to them
                iconBox.querySelectorAll('.customTabsHidden').forEach((el) => el.remove());
            }

            if (!source) {
                if (text) {
                    text.textContent = item.Title || item.Url;
                }
                link.setAttribute('href', this.safeMenuUrl(item.Url));
                ['target', 'rel', 'title', 'aria-label'].forEach((name) => link.removeAttribute(name));
                if (item.NewTab) {
                    link.setAttribute('target', '_blank');
                    link.setAttribute('rel', 'noopener noreferrer');
                }
                if (!item.Icon && !item.ImageUrl) {
                    item.Icon = 'link';
                }
            } else {
                if (model !== source) {
                    link.setAttribute('href', source.link.getAttribute('href') || '#');
                    ['target', 'rel'].forEach((name) => link.removeAttribute(name));
                    const icon = source.link.querySelector('.material-icons, svg, img');
                    iconBox.replaceChildren();
                    if (icon) {
                        const copy = icon.cloneNode(true);
                        copy.classList.remove('navMenuOptionIcon');
                        copy.classList.add('customTabsLeftIcon');
                        iconBox.appendChild(copy);
                    }
                    if (text) {
                        text.textContent = this.leftMenuLabel(source.link);
                    }
                }
                if (item.Title && text) {
                    text.textContent = item.Title;
                }
            }

            if (item.Icon || item.ImageUrl) {
                const icon = this.buildTabIcon({ Icon: item.Icon, ImageUrl: item.ImageUrl, TintImage: item.TintImage });
                const old = iconBox ? null : link.querySelector('.navMenuOptionIcon');
                if (icon) {
                    icon.classList.add('customTabsLeftIcon');
                    if (iconBox) {
                        iconBox.replaceChildren(icon);
                    } else if (old) {
                        icon.classList.add('navMenuOptionIcon');
                        old.replaceWith(icon);
                    }
                }
            }
            state.rows.push({ link: link, source: source ? source.link : null, key: entry.key });
            if (source && link.getAttribute('role') === 'button') {
                link.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        e.stopPropagation();
                        source.link.click();
                    }
                });
            }
            return row;
        },

        leftMenuClick: function(state, e) {
            const row = state.rows.find((r) => r.link.contains(e.target));
            if (!row) {
                return;
            }
            // KefinTweaks' menu only closes itself for some entries
            const drawer = state.box.closest('[data-kefin-desktop-drawer]');
            if (drawer) {
                setTimeout(() => {
                    const backdrop = drawer.isConnected && drawer.hasAttribute('data-kefin-drawer-open')
                        && drawer.querySelector('.MuiBackdrop-root');
                    if (backdrop) {
                        backdrop.click();
                    }
                }, 50);
            }
            if (!row.source || (row.link.hasAttribute('href') && (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey))) {
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            row.source.click();
        },

        // The entries as Jellyfin and other plugins make them, kept in this
        // browser for the settings page to list: one list per kind of entry
        recordLeftMenu: function(sources) {
            const groups = ['main', 'links', 'libraries', 'more', 'account', 'admin'];
            try {
                const stored = window.localStorage.getItem('customTabs.leftMenu');
                let sections = [];
                try {
                    sections = JSON.parse(stored || 'null').sections;
                } catch (e) {
                    // nothing kept yet
                }
                sections = groups.map((g, i) => (Array.isArray(sections) && Array.isArray(sections[i]) ? sections[i] : []));
                const known = {};
                sections.forEach((s) => s.forEach((e) => { known[e.key] = e; }));
                sources.forEach((s) => {
                    if (!known[s.key]) {
                        known[s.key] = { key: s.key, label: s.label };
                        sections[groups.indexOf(s.group)].push(known[s.key]);
                    }
                    if (s.section) {
                        Object.assign(known[s.key], { section: s.section, title: s.title !== s.section ? s.title : undefined, nested: s.nested || undefined, icon: s.icon || undefined, inside: s.inside || undefined, folded: s.folded || undefined });
                    }
                });
                // A plugin that lists fewer of its links than before
                if (sources.some((s) => s.section)) {
                    const here = new Set(sources.map((s) => s.key));
                    sections.forEach((s) => s.forEach((e) => {
                        if (e.section) {
                            e.gone = !here.has(e.key) || undefined;
                        }
                    }));
                }
                const json = JSON.stringify({ sections: sections });
                if (json !== stored) {
                    window.localStorage.setItem('customTabs.leftMenu', json);
                }
            } catch (e) {
                // storage blocked: the settings page lists what it can
            }
        },

        // The Settings page (mypreferencesmenu), which every layout has
        ensurePreferencesSettingsLink: function() {
            document.querySelectorAll('.adminSection').forEach((section) => {
                if (section.querySelector('.customTabsSettingsLink')) {
                    return;
                }

                const anchor = section.querySelector('a[href$="/metadata"]') || section.querySelector('a[href$="/dashboard"]');
                if (!anchor) {
                    return;
                }

                const link = anchor.cloneNode(true);
                link.classList.add('customTabsSettingsLink');
                link.setAttribute('href', this.settingsPageHash);

                const icon = link.querySelector('.listItemIcon');
                if (icon) {
                    icon.className = 'material-icons listItemIcon listItemIcon-transparent tab';
                    icon.textContent = '';
                }

                const text = link.querySelector('.listItemBodyText');
                if (text) {
                    text.textContent = 'Tabs and Menus';
                }

                anchor.after(link);
            });
        },

        // Drops every tab the plugin added, e.g. after the user logs out
        removeInjectedTabs: function() {
            document.querySelectorAll('[id^="customTabButton_"], [id^="customTabDrawerButton_"], [id^="customTabHeaderButton_"]')
                .forEach((element) => element.remove());

            // The older layout's home page comes with an empty place for each tab,
            // which it needs to switch between them: those are only emptied
            document.querySelectorAll('[id^="customTab_"]').forEach((element) => {
                if (element.classList.contains('pageTabContent')) {
                    element.textContent = '';
                } else {
                    element.remove();
                }
            });

            const main = document.querySelector('main');
            if (main) {
                main.classList.remove('customTabActive');
            }

            this.tabConfigs = {};
            this.renderedTabs = new WeakSet();
        },

        // Waits for the necessary page elements to be ready before acting
        waitForUI: function() {
            if (!this.isAuthenticated()) {
                console.debug('CustomTabs: No authenticated user, skipping UI check');
                return;
            }

            // Check if we are on the home page by looking at the URL hash
            const hash = window.location.hash;
            if (hash !== '' && hash !== '#/home' && hash !== '#/home.html' && !hash.includes('#/home?') && !hash.includes('#/home.html?')) {
                console.debug('CustomTabs: Not on main page, skipping UI check. Hash:', hash);
                return;
            }

            // If the UI is ready, create tabs; otherwise, wait and check again
            if (typeof ApiClient !== 'undefined' && document.querySelector('.emby-tabs-slider')) {
                console.debug('CustomTabs: UI elements available on main page, creating tabs');
                this.createCustomTabs();
            } else {
                console.debug('CustomTabs: Waiting for UI elements on main page...');
                setTimeout(() => this.waitForUI(), 200);
            }
        },

        // Fetches config and creates the tab elements in the DOM
        createCustomTabs: function() {
            console.debug('CustomTabs: Starting tab creation process');

            if (!this.isAuthenticated()) {
                console.debug('CustomTabs: No authenticated user, skipping tab creation');
                return;
            }

            const tabsSlider = document.querySelector('.emby-tabs-slider');
            if (!tabsSlider) {
                console.debug('CustomTabs: Tabs slider not found');
                return;
            }

            // Prevent creating duplicate tabs if they already exist
            if (tabsSlider.querySelector('[id^="customTabButton_"]')) {
                console.debug('CustomTabs: Custom tabs already exist in DOM, skipping creation');
                this.renderTabContent();
                return;
            }

            // Fetch tab configuration from the server
            ApiClient.fetch({
                url: ApiClient.getUrl('CustomTabs/Config'),
                type: 'GET',
                dataType: 'json',
                headers: {
                    accept: 'application/json'
                }
            }).then((configs) => {
                console.debug('CustomTabs: Retrieved config for', configs.length, 'tabs');

                const tabsSlider = document.querySelector('.emby-tabs-slider');
                if (!tabsSlider) {
                    console.error('CustomTabs: Tabs slider disappeared unexpectedly');
                    return;
                }

                this.ensureIconStyles();

                // Loop through configs and create a tab for each one
                configs.forEach((config, i) => {
                    const customTabId = `customTabButton_${i}`;
                    const customTabContentId = `customTab_${i}`;

                    // Final check to ensure this specific tab doesn't already exist
                    if (document.querySelector(`#${customTabId}`)) {
                        console.debug(`CustomTabs: Tab ${customTabId} already exists, skipping`);
                        return; // 'return' here acts like 'continue' in a forEach loop
                    }

                    console.log("CustomTabs: Creating custom tab:", config.Title);

                    const title = document.createElement("div");
                    title.classList.add("emby-button-foreground");
                    const showText = this.fillTabLabel(title, config);

                    const button = document.createElement("button");
                    button.type = "button";
                    button.setAttribute("is", "empty-button");
                    button.classList.add("emby-tab-button", "emby-button");
                    button.setAttribute("data-index", i + 2);
                    button.setAttribute("id", customTabId);
                    if (!showText) {
                        button.setAttribute("aria-label", config.Title);
                        button.setAttribute("title", config.Title);
                    }
                    button.appendChild(title);

                    // emby-tabs maps buttons to panels by position, so a tab
                    // shown on the right still needs its (hidden) button here.
                    if (this.isRightPlacement(config)) {
                        button.style.display = 'none';
                    }

                    tabsSlider.appendChild(button);
                    console.log(`CustomTabs: Added tab ${customTabId} to tabs slider`);

                    this.tabConfigs[customTabContentId] = config;
                });

                this.renderTabContent();

                console.log('CustomTabs: All custom tabs created successfully');
            }).catch((error) => {
                console.error('CustomTabs: Error fetching tab configs:', error);
            });
        },

        // --- Tab icons and images ---------------------------------------------

        // Icons used by default for tabs with these names (built-in or
        // custom) when no icon or image has been set for them. Each is an
        // alpha mask, drawn in the text colour so it matches the other tabs.
        defaultTabIcons: {
            'anime': 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAALs0lEQVR42u2df7BVVRXHP+fc+x5SQvIjEoyCzFQG0UTUBMs0B8RqRptmtB9WluiQTTGpTTVamTP+YdrvoiYc/0ic+MOSSWsqplJLiegHhcIE+INK7KGEzkN4795z++Os5Vts9j3n3PvOve/c11kze+7j/thnn/Vrr/Vdax+gpJJKKqmkkkoqqaSSSiqppJJKKqmkkkrqCgU9vN5GKYDurC+U17rD9FBGQz4rBZAzVTyMnQj0AQeBoQzfz4M/gfm7YayvMV4FoDcdAROAi4CLgdOAGUA/MAjsBjYC9wMPGSFEo2BOIHNktaqqfDdiHLrEDwFbjbYljd8By0ahWBUZLk0B3gQsBM6W1xPkfd8cwXhg/iuBdYa5NWBYNLIu2lY370fmu98UrcwqhND53izg/cAaYDMwYPaehrGMAeCPwFeAJeNBEGr6E4ANcqNDnptvNmoyGsBPZZ4wgRGBo/HnA/cA+5rMH5nh+3wzsBJ4lSOIniFd7Dfkhg5lZLw79Hd3JzDBCuVs4GceYQ4ba4uaCKPuscBdwLUSKPSMEHSRC+UmhhM0LcsYktePeJigzJ8A3GasRl1au9etm7ka4p7e1sTNFVYAPzQCaIxi6F7xLDDVRFWaU8wBHjHaXBvl9dxrD5u5b3b2m8JuvFOB552QbjRDmXC9CReVAYtysrQ0Qejc9wGTiyoE1f6lZuF5MmCrMD9wkqotOV8vzR1uBKb7hBAWxAJONdqfB+l9nQzMk7lt5LNJXqMO31+fWNqZwANiCQ3L96KYxBs6sFHVZc4zPPe6tYv3pkJYBKx1IY6xFkDD7AGdohM87/2zy1CMCuFi4EZRjrBIFnBUBxkyxSPwF8fgHqvC+JuAN8vflaIIoNbBuaOCgJCBCTzuUIXotABCuWBVhouTqC98wdFQHxNrJllqhfZ6mDB5DKO+OnAe8HYgCjvI+NABzmom7KsY4TSAAyn7RGiEGJIN+lVmb/d89roUgZNBEWqe+8q67zUEO3oZOcyb+aqlxxPj+LOAl4BtkqYflM8PyeviJlGZho/bgbtkM7tSstlGgitRodWAPxjm6fdPaSOiCs1Ii7zCFCsIgAuBWdUOMX8OcDuw3GywSjuBHwDriaHnzwAL5Heho23K/HMkU0Z++ygw2/Mb+9sQ+BOww1hNJEp3VsYwPHLyh22SQ+wQ5LQfeK0IdCFwjBFEJcEyI0FOL8ib+cgO/4wHXXRT/7qDMDaDE24ykZIK87YU3Egz0EuN1qnmLSIZWrbr1r/XCbiWpLCzxK085qCmSXN/D/IpIKjZTQOeMkyIMiCHtRQ8Z5XMXzWwwudl7iEPVKyQ9D0O3KHM+3oG0E/X9CRxSdR1IVVnWEuaKLF+LUG5VPl+68NlRoPp3O5oYNJI00Bl0K1GAHqdJQ76WHMYer8wIjTKERLXlJ9P0U5lzmbgOCO8ipmr6onsAsdCzgf+Q/OaQkNcGR+ThZFhk0mKNiYJBBzlBHKpBm1wXJy+fs7zm/3Al8x3ApOJAqxOsbq6YcwMx3Kybq4Bcb0B4Kom1qYC2ANxd8Fu4DInawtb1P7FOcLJ1oe+ZLAiVwjnAt8SjGWVCS99zF+ewnxb5TrLw3ylE4EVxFj/DQIvHOPwo0826NOa8ET/vRfgr+aD+wRBtBtr1Zhy4NH+frnoO1NucDRWcLfDzKQIpuJh/qnieuoJCqJa+p0mzJ9CXKz3lUv/JfuSu0lfn2IB/wb4syxM/fYg8FXgpJQN16XV5FPRaiaEqz3WWfFshoFJ9ADeIqaehP83szYdU4VPVljDZv/R9x8Uq5wLXCO8TNoDHoO4p8YXnRwEfk5cZD5dzMy1gKNFULdkDO3adUW6rk96opGKIwhLH5csO634ovP/wrEuda93MVL0j1LWqLxLKxg1iBsCWO8solmddAD4O3E99ffAX8T0Ol1VcmPqdSmZbB/wLuJuuQbZKl9qtTeYaEaFMJeRFpmI7KXIWoY84NaqRC6ui6k4plIlLqlNT0jBO9mCEZjM9L3AJcCvgN9IpnxQ3MQZxB1yJ3sghCzz2048zerPFaHWM8wTGiikkuF7D1aBJxIWVfGASA1n0QHd638JhRFVYfSyBAih0cK6lCHPeT6b3QZwF6SAcYF4j4ergs1kwcgDitHf4lqnrstqbtgB68uLVIF+DLxYBR4Xn1Sldyhvq4tkvmmez/aQX+ezKkwd+Laa3i4Bz6DzXQJFJWXwfMeiIG5hyUvgNZlntSCrL8/5QAeSqF4atrEXJ/HsE2aNtotOI61tUpELgUB95SNtVojGC9mkbYrxBKEw7haD47djXcPi4gcEIj+iBJs3jtPLVnCFA0X4elfTGnktrtQwWe8pzZDniQLIdaNdr+gC2OIUcCwEvQZ/M64dLv8Gga8xcnbgCOarpL8rkhumO5ltPWN2ORZCWOWAeTYUvVQKKUlwwyBxP+iNwBuTAETd3evAW2XiiPwbtmzfZ6VJGBgx9sd7GkYJzxMmaldb4OwDxxOfH5vJSPPXPuBpyc53O7lL4kE+xT+2kH/PvG+ufZIA7pIiStr3uznUhTxjfHafA9BlVZLMdRV1Q1fnyARbGTskmd+VgqxOlzrCBOBY4B2Cw+8vmBAGpM5hNblism1ffbjijMyZZSDw8tM5lBUtevkjSXCy0FxGTkgWRQhapHl9k/A1qfOvJVIruGaUhZXIuLGrmuD3oTMqDhTy5YIIwSrSC8CdwLuJe4GSoJtXEPc6XdQK0BSYTXmTlPFa3ZB10YHAxvfKQiMDlLkHMeyzIFQgNeKemRVdgLqzAmh2DYOCZj5L3PkwKPcwCXiNCGi2VNhmimsNsiS6epFzTDQQtbHhXifz9DdBFPtkodM8IZpaxFHAP8ivyyIPaxhucS114sI8rSiyCuFmsvf4WOZvdFxaYBbwYcGddkokNCCFlaXOIvW3Hy0oRuU2Hdv6cM0p7y5NCL8Tod7AgHRDLQjgMsNEZf6xUr1K+v37nDAvkCrXvh6FSZQfl7QqAOuXJxN3iKUJQZnzHCM9MurP+8UqdI4ah59CHzK5wauNEqg1/LpHkVpd7/IkAYQJBQo9OLGMuKW8z0RGvu9D3Ar+XyPAiPhxAGfKgvpMFGTh3poIbokT1oXE/Zm9iNQqbweyfKmZEEKZ4ALgJ8KsgCOPFClz/sbhT7lSiDcL89RfKsClzb0LWt3EClLgCST6eWK0xS5749cRH3CzRQYL4H3K+H/dSL+fMa+oS8a8UrCV4yQB6kWEVuHqh/KqK1uffCJx67fdFA8Kg1d4BLC2jcRurxF0L9YobJ8RSUlb2IJJKVq5HbicuIF1jWy8E+QivqL2gTYK5NMEFqnTew8/0oTzACMHs6PRCsBmhBrdbCJubZ8noedakby7YT7Z4gYaGk1qJwO2iVud7m/eNbmHO4kPhFfoULNDmMIg/ezCLvrxiGKEnrvEirvyrKCgCfSqFz5aNKHTQlDmPwV8gPjQ3KdlY693QQGU+fvbgR86Rbr53DFKhLWVhyWd7qzhCjrzcCbfpruPkYf4FeJxZaoBCzqshcqAew0IWDE13WsN8+2J+zy0Xu/pcUGQoWBdhiqE9R2ygsgAYvM5sovNIrwPewTXqjB8D+tbYyCYwj2oTzeieeKPazlvlnpk6LMJDLDvvUcQ2FqCIH3D5742cPhh68Jm68qAlUbz6jn5/AbxCZY07XOZM5/4lP4vBW7Jet0dkqEvce6vrWgn6LIQ6sAXgC86MXMrCaF95ADEpyQ/4eQPaetwW0SmSoZ/EnHtd4YklwqPDEgNY6v4+kMOQtAzT29XDf0gI23fbodZzWzY9hHFNY8mXm4YEbThGqttuo2WOh6KKoSZxE2vO1t0O48SH76blOOmF+BvMfE9kiBXrxGMoRDUbCdKzWCxhKtzJIusSj1iD3FteLMwf2uTeUpqU+t81C+CSUrwgvHChCKsQU3b958h2E064v/3FE/XhRKUbCippJJKKqmkkkoqqaSSSiqppJJKKqmkknKj/wFN77ccxk7/yAAAAABJRU5ErkJggg=='
        },

        // Builds a mask that redraws an image in one colour while keeping its
        // detail: light parts get the full colour, dark parts a faded one,
        // transparent parts stay clear. A one-colour image (e.g. a black
        // silhouette) has no light and dark to keep, so its whole shape is
        // used. Resolves with a data URL, or null if the image can't be read
        // (e.g. another site that doesn't allow it), when the plain shape is
        // used instead. Cached per image.
        tintMaskCache: {},
        tintMask: function(url) {
            if (this.tintMaskCache[url]) {
                return this.tintMaskCache[url];
            }

            const promise = new Promise((resolve) => {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => {
                    try {
                        const max = 128;
                        const nw = img.naturalWidth || max;
                        const nh = img.naturalHeight || max;
                        const scale = Math.min(1, max / Math.max(nw, nh)) || 1;
                        const w = Math.max(1, Math.round(nw * scale));
                        const h = Math.max(1, Math.round(nh * scale));
                        const canvas = document.createElement('canvas');
                        canvas.width = w;
                        canvas.height = h;
                        const ctx = canvas.getContext('2d');
                        ctx.drawImage(img, 0, 0, w, h);
                        const image = ctx.getImageData(0, 0, w, h);
                        const px = image.data;

                        // Brightness of the visible pixels, ignoring the
                        // extremes so a few stray pixels don't set the range
                        const levels = [];
                        for (let i = 0; i < px.length; i += 4) {
                            if (px[i + 3] > 25) {
                                levels.push((0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255);
                            }
                        }
                        if (!levels.length) {
                            resolve(null);
                            return;
                        }
                        levels.sort((a, b) => a - b);
                        const low = levels[Math.floor(levels.length * 0.02)];
                        const high = levels[Math.floor(levels.length * 0.98)];
                        const range = high - low;
                        const detailed = range > 0.12;

                        for (let i = 0; i < px.length; i += 4) {
                            let strength = 1;
                            if (detailed) {
                                const level = (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
                                const t = Math.min(1, Math.max(0, (level - low) / range));
                                strength = 0.28 + 0.72 * t;
                            }
                            px[i + 3] = Math.round(px[i + 3] * strength);
                            px[i] = px[i + 1] = px[i + 2] = 0;
                        }
                        ctx.putImageData(image, 0, 0);
                        resolve(canvas.toDataURL('image/png'));
                    } catch (e) {
                        resolve(null);
                    }
                };
                img.onerror = () => resolve(null);
                img.src = url;
            });

            this.tintMaskCache[url] = promise;
            return promise;
        },

        defaultTabIconFor: function(label) {
            const key = this.normaliseLabel(label);
            return Object.prototype.hasOwnProperty.call(this.defaultTabIcons, key) ? this.defaultTabIcons[key] : null;
        },

        buildDefaultIcon: function(label) {
            const mask = this.defaultTabIconFor(label);
            if (!mask) {
                return null;
            }
            const span = document.createElement('span');
            span.className = 'customTabIcon customTabMaskIcon';
            span.setAttribute('aria-hidden', 'true');
            span.style.setProperty('--ct-mask', `url("${mask}")`);
            return span;
        },

        // Returns the element for a tab's image or Material icon, or null when
        // the tab has neither. An image wins when both are configured. A tab
        // with neither falls back to its default icon, if its name has one.
        buildTabIcon: function(config) {
            const imageUrl = (config.ImageUrl || '').trim();
            const resolved = imageUrl.indexOf('CustomTabs/Images/') === 0 && typeof ApiClient !== 'undefined'
                ? ApiClient.getUrl(imageUrl)
                : imageUrl;
            if (imageUrl && config.TintImage) {
                // The image redrawn in the text colour, so it follows the theme
                // like Jellyfin's icons. Shown once its tint mask is ready.
                const span = document.createElement('span');
                span.className = 'customTabIcon customTabMaskIcon customTabTintedImage';
                span.setAttribute('aria-hidden', 'true');
                span.style.visibility = 'hidden';
                this.tintMask(resolved).then((mask) => {
                    span.style.setProperty('--ct-mask', `url("${(mask || resolved).replace(/"/g, '%22')}")`);
                    span.style.visibility = '';
                });
                return span;
            }
            if (imageUrl) {
                const img = document.createElement('img');
                // Uploaded images are stored as a server path, which has to go
                // through getUrl so it works when Jellyfin has a base URL.
                img.src = imageUrl.indexOf('CustomTabs/Images/') === 0 && typeof ApiClient !== 'undefined'
                    ? ApiClient.getUrl(imageUrl)
                    : imageUrl;
                img.alt = '';
                img.className = 'customTabIcon customTabImage';
                img.setAttribute('aria-hidden', 'true');
                return img;
            }

            // Jellyfin's Material icon font maps "material-icons <name>" to a
            // glyph, so only allow characters that appear in icon names.
            const iconName = (config.Icon || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
            if (iconName) {
                const span = document.createElement('span');
                span.className = `material-icons customTabIcon ${iconName}`;
                span.setAttribute('aria-hidden', 'true');
                return span;
            }

            return config.Title ? this.buildDefaultIcon(config.Title) : null;
        },

        // Text is only hidden when there is an icon or image to show instead
        shouldShowText: function(config, icon) {
            return !config.HideTitle || !icon || !config.Title;
        },

        // Fills a legacy tab's label and reports whether the text is shown
        fillTabLabel: function(container, config) {
            const icon = this.buildTabIcon(config);
            const showText = this.shouldShowText(config, icon);

            if (icon) {
                container.appendChild(icon);
            }

            if (showText) {
                const label = document.createElement('span');
                label.className = 'customTabLabel';
                label.textContent = config.Title;
                container.appendChild(label);
            }

            return showText;
        },

        ensureIconStyles: function() {
            if (document.getElementById('customTabsIconStyles')) {
                return;
            }

            const style = document.createElement('style');
            style.id = 'customTabsIconStyles';
            style.textContent = '.customTabIcon{vertical-align:middle;}'
                + '.customTabImage{height:1.5em;width:auto;max-width:6em;object-fit:contain;display:inline-block;}'
                + '.emby-button-foreground > .customTabIcon + .customTabLabel{margin-left:.4em;vertical-align:middle;}'
                + '.customTabHeaderButton .customTabImage{height:24px;max-width:48px;display:block;}'
                + '.customTabHeaderButton .customTabLabel{font-size:.875rem;white-space:nowrap;}'
                + '.customTabHeaderButton[aria-current="page"]{background-color:rgba(255,255,255,.12);}'
                // Jellyfin Enhanced gives its header buttons a display of their own, by
                // id and with !important, which brought switched-off icons back. The
                // :not(#...) matches everything and only makes this rule the stronger one
                + '.customTabsHidden:not(#customTabs):not(#customTabs),.customTabsGrouped:not(#customTabs):not(#customTabs),.customTabsIconReplaced:not(#customTabs):not(#customTabs),.customTabsEmptyWrapper,.customTabsMenuHidden,.customTabsMenuDup{display:none !important;}'
                // Folded entries keep their width: the menu would change size
                // with every click, and the user menu grow off the screen
                + '.customTabsMenuFolded,.customTabsLeftMenu .customTabsFoldClosed>:not(.customTabsFoldHead){visibility:hidden !important;'
                + 'height:0 !important;min-height:0 !important;margin-block:0 !important;padding-block:0 !important;border-block:0 !important;overflow:hidden !important;}'
                + 'li.customTabsMenuHeading.customTabsFoldHead{display:flex;align-items:center;justify-content:space-between;cursor:pointer;}'
                + 'li.customTabsMenuHeading.customTabsFoldHead:is(:hover,:focus-visible){opacity:1 !important;}'
                + '.customTabsFoldButton{display:flex;align-items:center;justify-content:space-between;width:100%;margin:0;padding:0;border:0;'
                + 'background:none;color:inherit;font:inherit;letter-spacing:inherit;text-transform:inherit;text-align:start;cursor:pointer;}'
                + '.customTabsFoldButton:focus-visible,li.customTabsMenuHeading.customTabsFoldHead:focus-visible{outline:2px solid currentColor;outline-offset:-2px;}'
                + '.customTabsFoldArrow{font-size:1.5rem !important;width:1em;height:1em;line-height:1;overflow:hidden;flex:none;transition:transform .15s;}'
                + '.sidebarHeader>.customTabsFoldButton{padding-inline-end:1em;}'
                // One entry with a section's entries nested under it
                + 'li.customTabsMenuHeading.customTabsMenuNest{opacity:1;}'
                + 'li.customTabsMenuHeading.customTabsMenuNest:is(:hover,:focus-visible){background-color:rgba(128,128,128,.16);}'
                + '.customTabsMenuNest .material-icons.customTabsMenuIcon{font-size:1.5rem;width:1em;height:1em;line-height:1;overflow:hidden;}'
                + '.customTabsMenuNest .customTabImage{width:24px;height:24px;}'
                + '.customTabsIndent.customTabsIndent:not(#customTabs,.customTabsLeftMenu *){padding-inline-start:calc(16px + 16px * var(--ct-indent)) !important;}'
                + '.customTabsNestButton{cursor:pointer;}'
                + '.navMenuOption.customTabsNestButton>.customTabsFoldArrow{margin-inline-start:auto;margin-inline-end:.5rem;}'
                + '.customTabsInside{list-style:none;}'
                + '.customTabsLeftMenu .MuiListItemButton-root.customTabsIndent,.customTabsLeftMenu .customTabsIndent>.MuiListItemButton-root,.customTabsLeftMenu li.customTabsLeftHeading.customTabsIndent{padding-inline-start:calc(16px + 16px * var(--ct-indent));}'
                + '.customTabsLeftMenu .navMenuOption.customTabsIndent{padding-inline-start:calc(2.4em + 1.5em * var(--ct-indent)) !important;}'
                + '.customTabsLeftMenu .sidebarHeader.customTabsIndent{margin-inline-start:calc(1.5em * var(--ct-indent));}'
                + '.customTabsFoldClosed .customTabsFoldArrow{transform:rotate(-90deg);}'
                // Header icons moved to the user menu stay clickable by script and
                // sit at the header's right edge, so their popups open there.
                // Repeated class beats themes that size every header button.
                + '.customTabsInUserMenu.customTabsInUserMenu.customTabsInUserMenu.customTabsInUserMenu.customTabsInUserMenu,'
                + '.customTabsInUserMenu.customTabsInUserMenu.customTabsInUserMenu.customTabsInUserMenu.customTabsInUserMenu :is(button,a,[role="button"]){position:absolute !important;right:0 !important;top:0 !important;'
                + 'width:1px !important;height:1px !important;min-width:0 !important;min-height:0 !important;margin:0 !important;padding:0 !important;'
                + 'opacity:0 !important;pointer-events:none !important;overflow:hidden !important;}'
                + '.customTabsUserMenuTab .material-icons{font-size:1.5rem;}'
                + '.customTabsUserMenuTab .customTabImage{width:24px;height:24px;}'
                + '.customTabsUserMenuIcon .material-icons,.customTabsUserMenuIcon svg{font-size:1.5rem;width:1.5rem;height:1.5rem;}'
                // The edited left menu, shown instead of the original lists
                + '.customTabsLeftEdited>:not(.customTabsLeftMenu){display:none !important;}'
                + '.customTabsLeftIcon.material-icons{font-size:1.5rem;}'
                + '.customTabsLeftIcon.navMenuOptionIcon.material-icons{font-size:1.36em;}'
                + '.MuiListItemIcon-root>.customTabsLeftIcon.customTabImage{width:24px;height:24px;}'
                + '.navMenuOption>.customTabsLeftIcon.customTabImage{width:1.5em;height:1.5em;}'
                + '.customTabsLeftDivider:not(.MuiDivider-root){border-bottom:1px solid rgba(128,128,128,.35);margin:.5em 0;}'
                + '.customTabsLeftHeadingPlain{padding:12px 16px 4px;font-size:.875rem;opacity:.7;list-style:none;}'
                + '.customTabsIconOnly{margin-left:0 !important;margin-right:0 !important;}'
                + '.customTabsOverrideIcon.material-icons{font-size:20px;}'
                // The Dashboard menu's folding item, like Jellyfin's Libraries there
                + '.customTabsDashGroup>[aria-expanded] .material-icons{font-size:1.5rem;}'
                + '.customTabsDashMenu .customTabsNested.customTabsFoldClosed:has(.Mui-selected)>.customTabsFoldHead{background-color:rgba(128,128,128,.2);}'
                + '.customTabsDashGroup>[role="group"][hidden]{display:none !important;}'
                + '.customTabsDashGroup>[role="group"]>a{padding-inline-start:32px;}'
                // Another icon in one of Jellyfin's (or a plugin's) header buttons
                + '.MuiIconButton-root .customTabsHeaderIcon.material-icons{font-size:1.5rem;}'
                + '.customTabsHeaderIcon.customTabImage{height:1.5rem;max-width:3rem;display:block;}'
                + '.customTabsHeaderIcon.customTabMaskIcon{width:1.5rem;height:1.5rem;display:block;}'
                // Default icons are masks filled with the text colour
                + '.customTabMaskIcon{display:inline-block;width:1.4em;height:1.4em;background-color:currentColor;vertical-align:middle;'
                + '-webkit-mask:var(--ct-mask) center/contain no-repeat;mask:var(--ct-mask) center/contain no-repeat;}'
                + '.MuiButton-startIcon>.customTabMaskIcon,.MuiListItemIcon-root>.customTabMaskIcon,.customTabHeaderButton>.customTabMaskIcon{width:22px;height:22px;}'
                // (all widths) an empty first item with an auto margin takes the free space, so the
                // icons sit against the avatar (a wrapper with display:contents ignores
                // margins, which is why the first real item can't do this)
                + '.customTabsIconGroup::before{content:"";flex:0 0 0;margin-left:auto;}'
                // the "More" dropdown comes after every tab. It has to stay among
                // them: Jellyfin adds tabs next to it, and failed (blanking the
                // page) while it was moved in with the icons
                + '.MuiToolbar-root>.MuiStack-root>[aria-controls="user-view-overflow-menu"]{order:99;}'
                // Breadcrumbs sharing the header's row: centred, and cut short
                // rather than pushing the icons out
                + '.MuiToolbar-root>.customTabsInlineTrail{flex:0 1000 auto;width:auto !important;min-width:0;align-self:center;}'
                + '.customTabsInlineTrail .kefinTweaks-breadcrumbs{display:block;padding:0 12px !important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}'
                // On narrow screens the header icons scroll sideways instead of
                // running off the edge. The group is right-aligned with an auto
                // margin rather than justify-content, so that when it overflows
                // the first icons can still be scrolled to.
                + '@media (max-width:1100px){'
                + '.customTabsIconGroup{overflow-x:auto;overflow-y:hidden;min-width:0;flex-shrink:1;flex-wrap:nowrap;'
                + 'justify-content:flex-start !important;scrollbar-width:none;-webkit-overflow-scrolling:touch;'
                + 'overscroll-behavior-x:contain;padding-top:4px;padding-bottom:4px;}'
                + '.customTabsIconGroup::-webkit-scrollbar{display:none;}'
                + '.customTabsIconGroup>*{flex-shrink:0;}'

                + '.customTabsPinnedRight{flex-shrink:0;}'
                + '}';
            document.head.appendChild(style);
        },

        // --- Right-hand header buttons -----------------------------------------
        // A tab with Placement "Right" gets a button among the header's icons
        // (search, cast, user and so on) instead of a tab in the left bar.

        isRightPlacement: function(config) {
            return (config.Placement || '').toLowerCase() === 'right';
        },

        // Icon or image only; the title becomes the tooltip. With neither set,
        // the title is shown as text so the button is never empty.
        fillHeaderButton: function(button, config) {
            const icon = this.buildTabIcon(config);
            if (icon) {
                button.appendChild(icon);
            } else {
                const label = document.createElement('span');
                label.className = 'customTabLabel';
                label.textContent = config.Title;
                button.appendChild(label);
            }

            button.classList.add('customTabHeaderButton');
            button.setAttribute('title', config.Title);
            button.setAttribute('aria-label', config.Title);
        },

        openTab: function(index) {
            // On the legacy home page, the tab bar handles switching panels
            const legacyTab = document.getElementById(`customTabButton_${index}`);
            if (legacyTab && legacyTab.classList.contains('emby-tab-button')) {
                legacyTab.click();
                return;
            }

            window.location.hash = `#/home?tab=${index + 2}`;
        },

        ensureLegacyHeaderButtons: function(configs) {
            const headerRight = document.querySelector('.skinHeader .headerRight');
            if (!headerRight) {
                return;
            }

            configs.forEach((config, i) => {
                const id = `customTabHeaderButton_${i}`;
                if (!this.isRightPlacement(config) || document.getElementById(id)) {
                    return;
                }

                const button = document.createElement('button');
                button.type = 'button';
                button.id = id;
                button.setAttribute('is', 'paper-icon-button-light');
                button.className = 'headerButton headerButtonRight paper-icon-button-light';
                this.fillHeaderButton(button, config);
                button.addEventListener('click', () => this.openTab(i));
                headerRight.appendChild(button);
                console.log(`CustomTabs: Added ${id} to the header`);
            });

            headerRight.classList.add('customTabsIconGroup');
            this.pinUserMenu(headerRight, headerRight.parentElement || headerRight);
            const items = Array.from(headerRight.children).filter((el) => !this.isUserMenuControl(el));
            this.recordHeaderIcons(items);
            this.arrangeHeaderIcons(headerRight, items);
        },

        // --- Right-hand header order --------------------------------------
        // Native buttons are matched on their accessible label. The settings
        // page cannot know which buttons a header has (Jellyfin's own and
        // other plugins'), so the labels seen here are kept in this browser's
        // storage, where the settings page (same origin) can list them.

        headerIconsStorageKey: 'customTabs.headerIcons',

        // Every name a header icon can be matched on, best first: aria-label,
        // title, a stable id, then the Material icon it shows. Plugins often
        // add icons with only an id or an icon-font glyph, and some redraw
        // their buttons with a different attribute set (e.g. the tooltip
        // moving between title and aria-label), so matching tries them all.
        // With an icon renamed on the settings page, these are its own names.
        nativeButtonNames: function(el) {
            const names = [];
            const add = (value) => {
                const name = (value || '').trim();
                if (name && names.indexOf(name) === -1) {
                    names.push(name);
                }
            };

            const nodes = [el].concat(Array.from(el.querySelectorAll('[aria-label], [title], [id]')));
            nodes.forEach((node) => add(this.ownName(node, 'aria-label')));
            nodes.forEach((node) => add(this.ownName(node, 'title')));
            // React and MUI generate ids like ":r3:" that change between loads
            nodes.forEach((node) => {
                if (node.id && node.id.indexOf(':') === -1 && !this.isOurHeaderButton(node)) {
                    add(node.id);
                }
            });

            const glyph = Array.from(el.querySelectorAll('.material-icons, .material-icons-outlined, .material-symbols-outlined, .material-symbols-rounded'))
                .find((icon) => !icon.classList.contains('customTabsHeaderIcon'));
            if (glyph) {
                add(glyph.textContent);
                add(Array.from(glyph.classList).find((c) => c.indexOf('material-') !== 0 && c.indexOf('customTabs') !== 0));
            }

            return names;
        },

        // An aria-label or title as it was before applyHeaderIconName changed it
        ownName: function(node, attribute) {
            const value = node.getAttribute(attribute);
            const kept = node.getAttribute(`data-ct-own-${attribute}`);
            return (kept !== null && value === node.getAttribute('data-ct-named') ? kept : value) || '';
        },

        // The settings page's changes to one of Jellyfin's (or another
        // plugin's) header icons, or null
        headerIconOverride: function(control) {
            const all = this.headerIconOverrides || {};
            if (!Object.keys(all).length || this.ourHeaderButtonIn(control)) {
                return null;
            }
            const key = this.headerIconKeys(control).find((name) => Object.prototype.hasOwnProperty.call(all, name));
            return key ? all[key] : null;
        },

        // Changes when an icon's copies in the user menu have to be made again
        headerIconLook: function(control) {
            const o = this.headerIconOverride(control);
            return o ? JSON.stringify([o.Title, o.Icon, o.ImageUrl, o.TintImage]) : '';
        },

        // The name to show for a header button in a menu
        headerIconTitle: function(button) {
            const o = this.headerIconOverride(button);
            if (o && o.Title) {
                return o.Title;
            }
            const named = button.matches('[aria-label], [title]') ? button : button.querySelector('[aria-label], [title]');
            return named ? this.ownName(named, 'aria-label') || this.ownName(named, 'title') : '';
        },

        // An icon to show for a header button in a menu
        headerIconCopy: function(button) {
            const o = this.headerIconOverride(button);
            const own = o && (o.ImageUrl || o.Icon) ? this.buildTabIcon({ ImageUrl: o.ImageUrl, Icon: o.Icon, TintImage: o.TintImage }) : null;
            if (own) {
                return own;
            }
            // (never one put there for a change that has just been undone)
            const source = Array.from(button.querySelectorAll('svg, .material-icons, [class*="material-icons"], img'))
                .find((el) => !el.classList.contains('customTabsHeaderIcon'));
            if (!source) {
                return null;
            }
            const icon = source.cloneNode(true);
            icon.removeAttribute('id');
            icon.classList.remove('customTabsIconReplaced');
            return icon;
        },

        // Gives one header button another name or icon, in place. Does
        // nothing when all is as it should be, and undoes itself.
        applyHeaderIconOverride: function(item) {
            if (this.ourHeaderButtonIn(item)) {
                return;
            }
            const o = this.headerIconOverride(item);
            if (!o && !item.querySelector('.customTabsHeaderIcon') && !item.hasAttribute('data-ct-named') && !item.querySelector('[data-ct-named]')) {
                return;
            }
            this.applyHeaderIconName(item, (o && o.Title) || '');

            const replacement = o && (o.ImageUrl || o.Icon) ? { ImageUrl: o.ImageUrl, Icon: o.Icon, TintImage: o.TintImage } : null;
            const signature = replacement ? `${o.ImageUrl}|${o.Icon}|${o.TintImage ? 't' : ''}` : '';
            let ours = item.querySelector('.customTabsHeaderIcon');
            if (replacement && (!ours || ours.dataset.ctSig !== signature)) {
                const icon = this.buildTabIcon(replacement);
                if (icon) {
                    icon.classList.add('customTabsHeaderIcon');
                    icon.dataset.ctSig = signature;
                }
                if (ours && icon) {
                    ours.replaceWith(icon);
                } else if (ours) {
                    ours.remove();
                }
                ours = icon;
            } else if (!replacement && ours) {
                ours.remove();
                ours = null;
            }

            const glyph = Array.from(item.querySelectorAll('svg, .material-icons, [class*="material-icons"], [class*="material-symbols"], img'))
                .find((el) => !el.classList.contains('customTabsHeaderIcon'));
            if (ours && !ours.isConnected) {
                if (glyph) {
                    glyph.parentElement.insertBefore(ours, glyph);
                } else {
                    const control = this.headerControlsIn(item)[0] || item;
                    control.insertBefore(ours, control.firstChild);
                }
            }
            // A name the icon font doesn't have draws nothing: keep the original
            const drawn = !!ours && (!ours.classList.contains('material-icons')
                || ['none', 'normal', ''].indexOf(window.getComputedStyle(ours, '::before').content) === -1);
            item.querySelectorAll('.customTabsIconReplaced').forEach((el) => {
                if (!drawn || el !== glyph) {
                    el.classList.remove('customTabsIconReplaced');
                }
            });
            if (drawn && glyph && !glyph.classList.contains('customTabsIconReplaced')) {
                glyph.classList.add('customTabsIconReplaced');
            }
        },

        applyHeaderIconName: function(item, title) {
            const attributes = ['aria-label', 'title'];
            const nodes = [item].concat(Array.from(item.querySelectorAll('[aria-label], [title], [data-ct-named]')))
                .filter((node) => !node.closest('svg'));
            const set = (node, name, value) => {
                if (value === null ? node.hasAttribute(name) : node.getAttribute(name) !== value) {
                    if (value === null) {
                        node.removeAttribute(name);
                    } else {
                        node.setAttribute(name, value);
                    }
                }
            };
            let named = false;
            nodes.forEach((node) => {
                const own = attributes.map((name) => (node.hasAttribute(name) ? this.ownName(node, name) : null));
                attributes.forEach((name, i) => {
                    if (own[i] === null) {
                        set(node, `data-ct-own-${name}`, null);
                    } else if (title) {
                        named = true;
                        set(node, `data-ct-own-${name}`, own[i]);
                        set(node, name, title);
                    } else {
                        // One this gave to an icon without a name goes again
                        set(node, name, node.hasAttribute(`data-ct-own-${name}`) && own[i] === '' ? null : own[i]);
                        set(node, `data-ct-own-${name}`, null);
                    }
                });
                set(node, 'data-ct-named', title && own.some((value) => value !== null) ? title : null);
            });
            if (title && !named) {
                const control = this.headerControlsIn(item)[0] || item;
                control.setAttribute('data-ct-own-title', '');
                control.setAttribute('data-ct-named', title);
                control.setAttribute('title', title);
            }
        },

        // Jellyfin draws the tooltip of a button itself, from its own name
        renameHeaderTooltips: function() {
            const tips = document.querySelectorAll('.MuiTooltip-tooltip');
            if (!tips.length) {
                return;
            }
            document.querySelectorAll('header.MuiAppBar-root [data-ct-named]').forEach((node) => {
                if (!node.matches(':hover, :focus-visible')) {
                    return;
                }
                const own = this.ownName(node, 'aria-label') || this.ownName(node, 'title');
                tips.forEach((tip) => {
                    const text = Array.from(tip.childNodes).find((child) => child.nodeType === Node.TEXT_NODE);
                    if (own && text && text.data === own) {
                        text.data = node.getAttribute('data-ct-named');
                    }
                });
            });
        },

        // The name shown on the settings page
        nativeButtonLabel: function(el) {
            return this.nativeButtonNames(el)[0] || '';
        },

        isOurHeaderButton: function(el) {
            return (el.id || '').indexOf('customTabHeaderButton_') === 0;
        },

        // The custom header button an item is or wraps, if any
        ourHeaderButtonIn: function(item) {
            return this.isOurHeaderButton(item) ? item : item.querySelector('[id^="customTabHeaderButton_"]');
        },

        // All keys an item can match in the saved order, best first
        // Buttons and links inside (or being) a header item
        headerControlsIn: function(item) {
            const selector = 'button, a[href], [role="button"]';
            return (item.matches(selector) ? [item] : []).concat(Array.from(item.querySelectorAll(selector)));
        },

        headerIconKeys: function(item) {
            const ours = this.ourHeaderButtonIn(item);
            if (ours) {
                const config = this.configs && this.configs[parseInt(ours.id.replace(/\D+/g, ''), 10)];
                return config && config.Id ? [`custom:${config.Id}`.toLowerCase()] : [];
            }

            return this.nativeButtonNames(item).map((name) => `stock:${this.normaliseLabel(name)}`);
        },

        headerIconRank: function(item, rank) {
            const keys = this.headerIconKeys(item);
            for (let i = 0; i < keys.length; i++) {
                if (rank.has(keys[i])) {
                    return rank.get(keys[i]);
                }
            }
            return undefined;
        },

        recordHeaderIcons: function(items) {
            const labels = [];
            items.forEach((item) => {
                // Skip ours and icons hidden by their plugin (e.g. SyncPlay when
                // unavailable), but keep ones switched off here, so they stay
                // on the settings page and can be switched back on
                if (this.ourHeaderButtonIn(item)
                    || (!item.getClientRects().length && !item.classList.contains('customTabsHidden'))) {
                    return; // ours, or hidden (e.g. SyncPlay when unavailable)
                }
                const label = this.nativeButtonLabel(item);
                if (label && labels.indexOf(label) === -1) {
                    labels.push(label);
                }
            });

            if (!labels.length) {
                return;
            }

            try {
                const json = JSON.stringify(labels);
                if (window.localStorage.getItem(this.headerIconsStorageKey) !== json) {
                    window.localStorage.setItem(this.headerIconsStorageKey, json);
                }
            } catch (e) {
                // Storage unavailable (private mode); the settings page then
                // only lists custom header buttons
            }
        },

        // Orders the items (in DOM order) inside container, moving any that
        // live elsewhere (e.g. in another plugin's wrapper) into it. Without a
        // saved order, custom buttons sit in front of the native
        // ones. With one, listed items follow it; custom buttons it does not
        // mention go first and unnamed native ones (e.g. some avatars) last.
        arrangeHeaderIcons: function(container, items) {
            if (!items.length) {
                return;
            }

            // Jellyfin's (and other plugins') icons switched off on the
            // settings page; matched on any of their names
            const hiddenIcons = this.hiddenHeaderIcons || [];
            const menuIcons = this.userMenuHeaderIcons || [];
            const hiddenInHeader = this.hiddenTabs || [];
            // The header fills in while the page loads, so an element that held a
            // single icon a moment ago (and was moved to the user menu) can turn
            // out to hold several. Only single icons are ever moved.
            document.querySelectorAll('.customTabsInUserMenu').forEach((el) => {
                if (this.headerControlsIn(el).length > 1) {
                    el.classList.remove('customTabsInUserMenu');
                }
            });

            items.forEach((item) => {
                if (this.ourHeaderButtonIn(item)) {
                    // A custom tab placed as a header icon, left out of the header
                    const keys = this.headerIconKeys(item);
                    item.classList.toggle('customTabsHidden', keys.some((key) => hiddenInHeader.indexOf(key) !== -1));
                    return;
                }
                const keys = this.headerIconKeys(item);
                const hide = hiddenIcons.length > 0
                    && keys.some((key) => hiddenIcons.indexOf(key) !== -1);
                item.classList.toggle('customTabsHidden', hide);
                // Moved to the user menu: kept in the page (its popup opens
                // from it) but out of sight
                // A group of several icons (another plugin's tray) is never
                // moved as a whole: its single icons are looked at one by one
                const controls = this.headerControlsIn(item);
                if (controls.length <= 1) {
                    const inMenu = !hide && menuIcons.length > 0
                        && keys.some((key) => menuIcons.indexOf(key) !== -1);
                    item.classList.toggle('customTabsInUserMenu', inMenu);
                } else {
                    item.classList.remove('customTabsInUserMenu');
                    controls.forEach((control) => {
                        const own = controls.some((other) => other !== control && control.contains(other))
                            ? [] : this.headerIconKeys(control);
                        control.classList.toggle('customTabsInUserMenu', !hide && menuIcons.length > 0
                            && own.some((key) => menuIcons.indexOf(key) !== -1));
                    });
                }
            });
            items.forEach((item) => {
                const controls = this.headerControlsIn(item);
                if (controls.length <= 1) {
                    this.applyHeaderIconOverride(item);
                } else {
                    // A group: each icon on its own
                    controls.filter((control) => !controls.some((other) => other !== control && control.contains(other)))
                        .forEach((control) => this.applyHeaderIconOverride(control));
                }
            });
            // Remembered, so they can go straight back if a redraw drops them
            this.iconClasses = new Map();
            items.forEach((item) => [item].concat(this.headerControlsIn(item)).forEach((el) => {
                const own = ['customTabsHidden', 'customTabsInUserMenu'].filter((name) => el.classList.contains(name));
                if (own.length) {
                    this.iconClasses.set(el, own);
                }
            }));
            items.forEach((item) => item.querySelectorAll('.customTabsIconReplaced')
                .forEach((el) => this.iconClasses.set(el, ['customTabsIconReplaced'])));

            // Icons inside the tab bar never belong there: Jellyfin Enhanced
            // puts its tray at the start of it, before the logo, because it
            // takes the tab bar for the header's action area. Unless the saved
            // order places them, they move in front of Jellyfin's icons.
            const bar = this.getModernBar();
            const misplaced = (item) => !!bar && bar.contains(item) && !this.ourHeaderButtonIn(item);

            // No saved order: leave every other native icon where it is
            // (other plugins' included) and keep ours, then any misplaced
            // icons, just in front of the first native icon in the container
            if (!this.headerIconOrder || !this.headerIconOrder.length) {
                const moving = items.filter((item) => this.ourHeaderButtonIn(item))
                    .concat(items.filter(misplaced));
                if (!moving.length) {
                    return;
                }
                const anchor = items.find((item) => !this.ourHeaderButtonIn(item) && !misplaced(item)
                    && item.parentElement === container) || null;
                const next = (el) => {
                    const after = el.nextElementSibling;
                    return after && after.classList.contains('customTabsPhoneMore') ? after.nextElementSibling : after;
                };
                const together = moving.every((el, i) => el.parentElement === container
                    && next(el) === (i + 1 < moving.length ? moving[i + 1] : anchor));
                if (!together) {
                    moving.forEach((el) => container.insertBefore(el, anchor));
                }
                return;
            }

            // With a saved order, only the icons it lists are moved (gathered
            // into the container in that order), plus custom buttons it does
            // not mention, which go just in front of them. Icons it does not
            // list (e.g. ones another plugin added after the order was saved)
            // are left exactly where their plugin put them.
            const rank = new Map(this.headerIconOrder.map((key, i) => [String(key).toLowerCase(), i]));
            const ranked = [];
            const unrankedOurs = [];
            const unrankedMisplaced = [];
            items.forEach((item, position) => {
                const r = this.headerIconRank(item, rank);
                if (r !== undefined) {
                    ranked.push({ item, r, position });
                } else if (this.ourHeaderButtonIn(item)) {
                    unrankedOurs.push(item);
                } else if (misplaced(item)) {
                    unrankedMisplaced.push(item);
                }
            });

            ranked.sort((a, b) => a.r - b.r || a.position - b.position);
            const desired = unrankedOurs.concat(unrankedMisplaced, ranked.map((entry) => entry.item));
            if (!desired.length) {
                return;
            }

            const inContainer = Array.from(container.children).filter((child) => desired.indexOf(child) !== -1);
            const inPlace = inContainer.length === desired.length
                && inContainer.every((child, i) => child === desired[i]);
            if (inPlace) {
                return;
            }

            // Re-insert them as one run where the first of them inside the
            // container is now (or the first native icon there)
            const marker = document.createComment('customTabs');
            const anchor = inContainer[0]
                || items.find((item) => item.parentElement === container && !this.ourHeaderButtonIn(item))
                || null;
            container.insertBefore(marker, anchor);
            desired.forEach((item) => container.insertBefore(item, marker));
            marker.remove();
            console.debug('CustomTabs: Reordered the header icons');
        },

        // Run customTabsPlugin.debugHeader() in the browser console to see
        // what the plugin makes of the header: each right-hand icon, the
        // names it can be matched on, and its place in the saved order.
        debugHeader: function() {
            const rank = new Map((this.headerIconOrder || []).map((key, i) => [String(key).toLowerCase(), i]));
            const group = this.getModernHeaderRightGroup();
            const legacy = document.querySelector('.skinHeader .headerRight');
            const items = group ? group.items : (legacy ? Array.from(legacy.children) : []);
            const describe = (el) => el ? `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : ''}` : '(none)';
            const rows = items.map((item, i) => {
                const r = this.headerIconRank(item, rank);
                return {
                    position: i + 1,
                    names: this.headerIconKeys(item).join(', ') || '(no name)',
                    savedPlace: r === undefined ? '(not in saved order)' : r + 1,
                    element: describe(item),
                    parent: describe(item.parentElement),
                    visible: item.getClientRects().length > 0
                };
            });

            const toolbar = document.querySelector('header.MuiAppBar-root .MuiToolbar-root');
            const toolbarChildren = toolbar ? Array.from(toolbar.children).map((child) => describe(child)
                + ' [' + Array.from(child.querySelectorAll('button, a[href]')).map((c) => this.nativeButtonLabel(c) || '?').join(', ') + ']') : [];
            const tabBar = this.getModernBar();
            const tabBarChildren = tabBar ? Array.from(tabBar.children).map((child) => describe(child)
                + ' [' + (this.nativeButtonLabel(child) || child.textContent.trim().slice(0, 30)) + ']') : [];
            const drawerLists = this.getModernDrawerLists().map((ul, i) => `list ${i + 1}: `
                + Array.from(ul.children).map((child) => describe(child) + ' [' + child.textContent.trim().slice(0, 30)
                    + (child.querySelector('.MuiListItemIcon-root') ? ', has icon slot' : '') + ']').join(' | '));
            console.log('CustomTabs header debug', {
                drawerLists: drawerLists.length ? drawerLists : '(side menu not open or not rendered)',
                toolbarChildren: toolbarChildren,
                tabBarChildren: tabBarChildren,
                layout: group ? 'modern' : (legacy ? 'legacy' : 'not found'),
                tabBarFound: !!this.getModernBar(),
                savedHeaderIconOrder: this.headerIconOrder,
                recorded: (() => { try { return JSON.parse(localStorage.getItem(this.headerIconsStorageKey) || '[]'); } catch (e) { return 'unavailable'; } })()
            });
            console.table(rows);
            return rows;
        },

        // The clickable elements on the right of the modern header (after the
        // tab links, or after the menu button when the links are collapsed
        // into the drawer), whatever they are: MUI IconButtons, plain buttons
        // or links added by other plugins. Returns the closest container
        // holding all of them, and for each one the child of that container
        // it sits in, which is what gets moved.
        getModernHeaderRightGroup: function() {
            if (document.body.classList.contains('dashboardDocument')) return null;
            const toolbar = document.querySelector('header.MuiAppBar-root .MuiToolbar-root');
            if (!toolbar) {
                return null;
            }

            // Search the whole app bar: a plugin can put its icons next to the
            // toolbar rather than inside it
            const root = toolbar.closest('header.MuiAppBar-root') || toolbar;
            const selector = 'button, a[href], [role="button"]';
            const allControls = Array.from(root.querySelectorAll(selector))
                // The More button is ours and goes wherever the folding puts it: taken for
                // an icon, new header buttons were copied from it and icons were moved
                // to and fro around it
                .filter((el) => !(el.parentElement && el.parentElement.closest(selector)) && !el.classList.contains('customTabsPhoneMore'));
            let controls = allControls;

            // Every control in the toolbar is a header icon except the menu
            // button, the back button (shown on pages other than home), the
            // server logo / home link and the tab links. This goes by what a
            // control is, not where it sits: other plugins put their icons in
            // different places (Jellyfin Enhanced can put its tray right after
            // the menu button), and only icons listed in the saved order are
            // ever moved.
            const bar = this.getModernBar();
            const beforeBar = (el) => bar && (bar.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING);
            // Inside the tab bar only links are tabs; a plugin's icon buttons
            // can end up in there too (Jellyfin Enhanced's tray can)
            const isLeftControl = (el) => this.isHeaderMenuButton(el) || this.isHeaderBackButton(el)
                || this.isUserMenuControl(el)
                || el.getAttribute('aria-controls') === 'user-view-overflow-menu'
                || this.isHomeLink(el) || (bar && bar.contains(el) && !this.isIconControl(el))
                || (beforeBar(el) && this.isHeaderLogo(el));
            controls = allControls.filter((el) => !isLeftControl(el));

            if (!controls.length) {
                return null;
            }

            // Each icon's item is the outermost wrapper holding only that icon
            // (e.g. a tooltip span), so icons that a plugin groups in its own
            // wrapper can still be ordered one by one. Counting every control
            // in the toolbar keeps a wrapper that also holds the menu button
            // or logo from being moved.
            const controlCount = (el) => allControls.filter((c) => el.contains(c)).length;
            const items = controls.map((el) => {
                let item = el;
                while (item.parentElement && item.parentElement !== toolbar && item.parentElement !== root
                    && item.parentElement !== bar && controlCount(item.parentElement) === 1) {
                    item = item.parentElement;
                }
                return item;
            });

            return { toolbar, controls, items };
        },

        ensureModernHeaderButtons: function() {
            const wanted = this.configs
                .map((config, i) => ({ config, i }))
                .filter((entry) => this.isRightPlacement(entry.config));

            let group = this.getModernHeaderRightGroup();
            if (!group) {
                return;
            }

            // Style source: a native MUI icon button with an icon, else any
            // native control with one
            // Prefer icons right of the tab bar, so an unrecognised control on
            // the left (or a plugin's tray) never becomes the insert point
            const bar = this.getModernBar();
            const allNatives = group.controls.filter((el) => !this.isOurHeaderButton(el));
            const rightNatives = bar
                ? allNatives.filter((el) => !bar.contains(el) && (bar.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING))
                : allNatives;
            const pick = (natives) => natives.find((el) => el.classList.contains('MuiIconButton-root') && el.querySelector('svg'))
                || natives.find((el) => el.querySelector('svg, .material-icons'))
                || natives[0];
            const template = pick(rightNatives) || pick(allNatives);

            if (!template) {
                return;
            }

            // Everything is gathered in the container of the native icon used
            // as the template, normally Jellyfin's own icon group
            const templateItem = group.items.find((item) => item.contains(template));
            const container = templateItem.parentElement;
            // Lets the icon row scroll on narrow screens (see ensureIconStyles).
            // Never the toolbar itself, which would scroll the menu button too.
            const toolbar = document.querySelector('header.MuiAppBar-root .MuiToolbar-root');
            if (container !== toolbar && !container.matches('header') && !container.classList.contains('customTabsIconGroup')) {
                container.classList.add('customTabsIconGroup');
            }

            let added = false;
            wanted.forEach(({ config, i }) => {
                const id = `customTabHeaderButton_${i}`;
                const existing = document.getElementById(id);
                if (existing && existing.closest('header.MuiAppBar-root')) {
                    return;
                }
                if (existing) {
                    // Left in the classic header, which the dashboard uses and
                    // which is out of sight here
                    existing.remove();
                }

                const button = template.cloneNode(false);
                button.id = id;
                button.removeAttribute('aria-describedby');
                button.removeAttribute('aria-haspopup');
                button.removeAttribute('aria-controls');
                button.removeAttribute('aria-expanded');
                button.removeAttribute('aria-label');
                button.removeAttribute('title');
                if (button.tagName === 'A') {
                    button.setAttribute('href', `#/home?tab=${i + 2}`);
                } else {
                    button.addEventListener('click', () => this.openTab(i));
                }
                this.fillHeaderButton(button, config);
                container.insertBefore(button, templateItem);
                added = true;
                console.log(`CustomTabs: Added ${id} to the modern header`);
            });

            if (added) {
                group = this.getModernHeaderRightGroup() || group;
            }

            // Runs even with no custom header buttons, so Jellyfin's own icons
            // can be reordered and listed on the settings page
            this.recordHeaderIcons(group.items);
            this.arrangeHeaderIcons(container, group.items);
            this.renameHeaderTooltips();
            this.pinUserMenu(container, toolbar.closest('header') || toolbar);
        },

        // --- Jellyfin 12 Modern layout ---------------------------------------
        // The Modern layout builds its header with React and MUI. The legacy
        // .skinHeader still exists but its container is display:none, so tabs
        // injected there are never visible. These helpers add the tab to the
        // React header instead, and render its content into <main>.

        // Emotion generates the class hashes (css-x5lcu9 and friends) at build
        // time, so they change whenever jellyfin-web is rebuilt. Match on the
        // stable MUI component classes only, and clone a live sibling for the
        // rest of the styling.
        getModernBar: function() {
            if (document.body.classList.contains('dashboardDocument')) return null;
            // The stack holding the tab links; the icon group on the right can
            // be a stack too, so require a tab link (text button or home tab)
            const stacks = Array.from(document.querySelectorAll('header.MuiAppBar-root .MuiToolbar-root .MuiStack-root'));
            return stacks.find((stack) => stack.querySelector('a.MuiButton-root, a[href^="#/home?tab="]')) || null;
        },

        // Below roughly 768px the header links unmount and MUI renders a drawer
        getModernDrawerList: function() {
            if (document.body.classList.contains('dashboardDocument')) return null;
            return document.querySelector('.MuiDrawer-paper ul.MuiList-root');
        },

        // Every list in the drawer: Jellyfin keeps the libraries in their own
        // list (under a "Media" heading), apart from Home and Favorites
        getModernDrawerLists: function() {
            if (document.body.classList.contains('dashboardDocument')) return [];
            return Array.from(document.querySelectorAll('.MuiDrawer-paper ul.MuiList-root'))
                .filter((ul) => !ul.closest('.customTabsLeftMenu'));
        },

        // The React header itself, so pages that show it without tab links
        // (e.g. with a back button) are still recognised
        isModernLayout: function() {
            if (document.body.classList.contains('dashboardDocument')) return false;
            return !!document.querySelector('header.MuiAppBar-root .MuiToolbar-root')
                || !!this.getModernBar() || !!this.getModernDrawerList();
        },

        initModern: function() {
            if (typeof ApiClient === 'undefined') {
                console.debug('CustomTabs: Waiting for ApiClient on modern layout...');
                setTimeout(() => this.initModern(), 200);
                return;
            }

            if (!this.isAuthenticated()) {
                console.debug('CustomTabs: No authenticated user, skipping modern tabs');
                this.removeInjectedTabs();
                return;
            }

            this.loadConfigs().then((configs) => {
                // Without any custom tabs too: the header's own tabs and icons
                // can be edited as well
                this.ensureModernStyles();
                this.ensureIconStyles();
                this.syncModern();
                this.startModernObserver();
                this.headerSynced = true;
            });
        },

        // React re-renders the header on navigation and discards anything we
        // appended, so watch for it and put the tab back.
        startModernObserver: function() {
            if (this.modernObserver) {
                return;
            }

            this.modernObserver = new MutationObserver(() => {
                if (this.modernMutating) {
                    return;
                }
                this.scheduleModernSync();
            });

            this.modernObserver.observe(document.body, { childList: true, subtree: true });
            console.debug('CustomTabs: Watching for React re-renders');
        },

        scheduleModernSync: function() {
            if (this.modernPending) {
                return;
            }

            this.modernPending = true;
            requestAnimationFrame(() => {
                this.modernPending = false;
                this.syncModern();
            });
        },

        stopModernObserver: function() {
            if (!this.modernObserver) {
                return;
            }

            this.modernObserver.disconnect();
            this.modernObserver = null;
            console.debug('CustomTabs: Stopped watching for React re-renders');
        },

        syncModern: function() {
            if (!this.isAuthenticated()) {
                this.stopModernObserver();
                this.removeInjectedTabs();
                return;
            }

            if (!this.configs) {
                return;
            }

            this.modernMutating = true;
            try {
                // Nothing set for tabs: Jellyfin's stay as they are. (Once
                // changed on this page, they also need changing back.)
                this.tabsEdited = this.tabsEdited || !!(this.configs.length || this.tabOrder.length || this.hiddenTabs.length
                    || this.hiddenDrawerTabs.length || Object.keys(this.tabOverrides).length);
                if (this.tabsEdited) {
                    this.ensureModernTabs();
                }
                this.ensureModernHeaderButtons();
                this.renderModernContent();
            } finally {
                this.modernMutating = false;
            }
        },

        ensureModernStyles: function() {
            if (document.getElementById('customTabsModernStyles')) {
                return;
            }

            const style = document.createElement('style');
            style.id = 'customTabsModernStyles';
            style.textContent = '[id^="customTabButton_"][aria-current="page"]{background-color:rgba(255,255,255,.12);}'
                + '[id^="customTab_"]{min-height:calc(100vh - 48px);}'
                + 'main.customTabActive > *:not([id^="customTab_"]){display:none !important;}';
            document.head.appendChild(style);
        },

        ensureModernTabs: function() {
            const bar = this.getModernBar();
            if (bar) {
                this.configs.forEach((config, i) => {
                    const id = `customTabButton_${i}`;
                    if (this.isRightPlacement(config) || bar.querySelector(`[id="${id}"]`)) {
                        return;
                    }

                    const template = Array.from(bar.children).find((el) => el.tagName === 'A'
                        && (el.getAttribute('href') || '').indexOf('#/home?tab=') === 0);

                    if (!template) {
                        return;
                    }

                    bar.appendChild(this.cloneModernTab(template, config, i, id));
                    console.log(`CustomTabs: Added ${id} to the modern header`);
                });

                this.arrangeTabs(bar, '[id^="customTabButton_"]');
            }

            const list = this.getModernDrawerList();
            if (list) {
                this.configs.forEach((config, i) => {
                    const id = `customTabDrawerButton_${i}`;
                    if (list.querySelector(`[id="${id}"]`)) {
                        return;
                    }

                    const items = Array.from(list.children).filter((el) => el.tagName === 'LI');
                    const template = items.find((el) => {
                        const link = el.querySelector('a');
                        return link && (link.getAttribute('href') || '').indexOf('#/home?tab=') === 0;
                    });

                    if (!template) {
                        return;
                    }

                    const item = template.cloneNode(true);
                    const link = item.querySelector('a');
                    if (!link) {
                        return;
                    }

                    link.id = id;
                    this.decorateModernTab(link, config, i, true);
                    list.appendChild(item);
                    console.log(`CustomTabs: Added ${id} to the modern drawer`);
                });

                this.arrangeTabs(list, '[id^="customTabDrawerButton_"]');
            }

            // The other drawer lists hold more of Jellyfin's own tabs (the
            // libraries): give them their renames, icons and hiding too
            this.getModernDrawerLists().forEach((other) => {
                if (other !== list) {
                    this.applyStockChanges(other);
                }
            });
        },

        // Renames, icon changes and hiding for the built-in items of a list
        // that holds no custom tabs, without reordering it
        applyStockChanges: function(container) {
            const hidden = this.hiddenDrawerTabs || [];
            const isDrawer = container.tagName === 'UL' || container.classList.contains('MuiList-root');
            Array.from(container.children).forEach((el) => {
                // Only navigation items: skip headings, dividers and nested lists
                if (!el.querySelector('a[href], [role="button"]') && !(el.tagName === 'A' && el.getAttribute('href'))) {
                    return;
                }
                if (el.querySelector('ul.MuiList-root')) {
                    return;
                }
                const key = `stock:${this.stockLabel(el)}`;
                this.applyStockOverride(el, isDrawer);
                el.classList.toggle('customTabsHidden', hidden.indexOf(key) !== -1);
            });
        },

        normaliseLabel: function(text) {
            return (text || '').replace(/\s+/g, ' ').trim().toLowerCase();
        },

        // "custom:<id>" for our tabs, "stock:<label>" for Jellyfin's own
        tabKey: function(el, selector) {
            const ours = el.matches(selector) ? el : el.querySelector(selector);
            if (ours) {
                const config = this.configs && this.configs[parseInt(ours.id.replace(/\D+/g, ''), 10)];
                return config && config.Id ? `custom:${config.Id}`.toLowerCase() : null;
            }

            return `stock:${this.stockLabel(el)}`;
        },

        // A built-in tab's original label, remembered the first time it is
        // seen, so a renamed tab keeps its key for ordering and hiding
        stockLabels: new WeakMap(),

        stockLabel: function(el) {
            if (!this.stockLabels.has(el)) {
                // Other plugins make their tabs by copying one of Jellyfin's,
                // and the copy comes with what was done to the original
                if (el.dataset.ctLabel !== undefined) {
                    this.cleanCopiedTab(el);
                }
                const label = this.normaliseLabel(el.textContent);
                this.stockLabels.set(el, label);
                el.dataset.ctLabel = label;
            }
            return this.stockLabels.get(el);
        },

        // Takes our changes to the original off a copy of a tab
        cleanCopiedTab: function(el) {
            const link = el.tagName === 'A' ? el : (el.querySelector('a') || el);
            if (link.dataset.ctTitled) {
                link.removeAttribute('title');
                link.removeAttribute('aria-label');
                delete link.dataset.ctTitled;
            }
            const icon = link.querySelector('.customTabsOverrideIcon');
            if (icon && icon.classList.contains('material-icons')) {
                // The other plugin has put its own icon in this one
                Array.from(icon.parentElement.children).forEach((child) => {
                    if (child !== icon) {
                        child.remove();
                    }
                });
                icon.classList.remove('customTabsOverrideIcon');
                delete icon.dataset.ctSig;
            } else if (icon) {
                icon.remove();
            }
            [el].concat(Array.from(el.querySelectorAll('.customTabsHidden, .customTabsIconOnly')))
                .forEach((node) => node.classList.remove('customTabsHidden', 'customTabsIconOnly'));
        },

        // Applies the settings page's changes to one of Jellyfin's own tabs:
        // a new label, hidden text, a hidden or replaced icon. Idempotent, and
        // undoes itself when the change is removed. The drawer keeps its text.
        applyStockOverride: function(el, isDrawer) {
            const key = `stock:${this.stockLabel(el)}`;
            const o = (this.tabOverrides && this.tabOverrides[key]) || null;
            const link = el.tagName === 'A' ? el : (el.querySelector('a') || el);

            // Text: the header button keeps its label in a trailing text node,
            // the drawer item in MuiListItemText
            let textTarget = link.__ctTextTarget;
            if (!textTarget || !link.contains(textTarget)) {
                textTarget = isDrawer
                    ? link.querySelector('.MuiListItemText-root span, .MuiListItemText-primary, .MuiTypography-root')
                    : Array.from(link.childNodes).reverse()
                        .find((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim() !== '');
                if (textTarget) {
                    link.__ctTextTarget = textTarget;
                    link.__ctOriginalText = textTarget.textContent;
                }
            }

            const original = link.__ctOriginalText || '';
            const label = (o && o.Title) ? o.Title : original.trim();
            const hideText = !!(o && o.HideTitle) && !isDrawer;
            if (textTarget) {
                const wanted = hideText ? '' : ((o && o.Title) ? o.Title : original);
                if (textTarget.textContent !== wanted) {
                    textTarget.textContent = wanted;
                }
            }

            if (hideText) {
                if (link.getAttribute('title') !== label) {
                    link.setAttribute('title', label);
                    link.setAttribute('aria-label', label);
                    link.dataset.ctTitled = '1';
                }
            } else if (link.dataset.ctTitled) {
                link.removeAttribute('title');
                link.removeAttribute('aria-label');
                delete link.dataset.ctTitled;
            }

            // Icon
            const hideIcon = !!(o && o.HideIcon);
            const replacement = (o && (o.ImageUrl || o.Icon)) ? { ImageUrl: o.ImageUrl, Icon: o.Icon, TintImage: o.TintImage } : null;
            // Without a chosen icon, a tab whose (new) name has a default icon
            // uses that instead of Jellyfin's
            const shownName = this.normaliseLabel(label);
            const useDefault = !replacement && !!this.defaultTabIconFor(shownName);
            const signature = replacement ? `${replacement.ImageUrl}|${replacement.Icon}|${replacement.TintImage ? 't' : ''}` : (useDefault ? `default:${shownName}` : '');
            let slot = link.querySelector('.MuiButton-startIcon, .MuiListItemIcon-root');
            let ours = link.querySelector('.customTabsOverrideIcon');

            if ((replacement || useDefault) && !hideIcon) {
                if (!ours || ours.dataset.ctSig !== signature) {
                    const icon = replacement ? this.buildTabIcon(replacement) : this.buildDefaultIcon(shownName);
                    if (icon) {
                        icon.classList.add('customTabsOverrideIcon');
                        icon.dataset.ctSig = signature;
                        if (!slot) {
                            slot = document.createElement(isDrawer ? 'div' : 'span');
                            slot.className = isDrawer ? 'MuiListItemIcon-root customTabsAddedSlot' : 'MuiButton-startIcon customTabsAddedSlot';
                            link.insertBefore(slot, link.firstChild);
                        }
                        if (ours) {
                            ours.replaceWith(icon);
                        } else {
                            slot.appendChild(icon);
                        }
                        ours = icon;
                    }
                }
            } else if (ours) {
                ours.remove();
                ours = null;
            }

            if (slot) {
                // Jellyfin's own icon hides when replaced or hidden
                Array.from(slot.children).forEach((child) => {
                    if (!child.classList.contains('customTabsOverrideIcon')) {
                        child.classList.toggle('customTabsHidden', hideIcon || !!ours);
                    }
                });
                slot.classList.toggle('customTabsHidden', hideIcon);
                slot.classList.toggle('customTabsIconOnly', hideText);
            }
        },

        // The drawer (hamburger) button. MUI marks it edge="start"; the label
        // check covers builds without that, but deliberately not "User menu"
        isHeaderMenuButton: function(el) {
            if (el.classList.contains('MuiIconButton-edgeStart') || el.querySelector('svg[data-testid="MenuIcon"]')) {
                return true;
            }
            const label = (this.ownName(el, 'aria-label') || this.ownName(el, 'title')).trim();
            return /^(open |toggle |show )?(the )?(main |navigation )?(menu|navigation|drawer|sidebar)$/i.test(label);
        },

        // The user menu (profile picture) stays pinned at the right end of
        // the header, outside the icon row, like the menu button on the left
        isUserMenuControl: function(el) {
            if (el.classList.contains('headerUserButton') || el.querySelector('.MuiAvatar-root')) {
                return true;
            }
            const label = (this.ownName(el, 'aria-label') || this.ownName(el, 'title')).trim();
            return /^(user menu|account|my account|profile|user profile)$/i.test(label);
        },

        // Keeps the user menu just after the icon row, so it doesn't scroll
        // away with the other icons on narrow screens
        pinUserMenu: function(container, root) {
            const controls = Array.from(root.querySelectorAll('button, a[href], [role="button"]'));
            const userMenu = controls.find((el) => this.isUserMenuControl(el));
            if (!userMenu) {
                return;
            }

            // With a single icon its wrapper is the item, so the container is
            // the toolbar itself; the user menu must stay inside it
            if (container.contains(userMenu) && !container.matches('.MuiToolbar-root, header')) {
                // Move the outermost wrapper inside the row that holds only it
                let item = userMenu;
                while (item.parentElement && item.parentElement !== container) {
                    item = item.parentElement;
                }
                if (item.parentElement === container) {
                    item.classList.add('customTabsPinnedRight');
                    container.after(item);
                }
            }

            this.keepUserMenuAtEnd(userMenu);
        },

        // The user menu belongs at the right edge of the header. Other
        // plugins can add their own wrappers to the header after it, and once
        // their icons are gathered with Jellyfin's those wrappers are left
        // empty but can still take up space (padding or margins), which
        // pushes the user menu in from the edge. Empty wrappers are collapsed
        // and the user menu is kept last.
        keepUserMenuAtEnd: function(userMenu) {
            // Newer header only; the classic header keeps its own layout
            const row = userMenu.closest('header.MuiAppBar-root .MuiToolbar-root');
            if (!row) {
                return;
            }

            let top = userMenu;
            while (top.parentElement && top.parentElement !== row) {
                top = top.parentElement;
            }
            if (top.parentElement !== row) {
                return;
            }

            const bar = this.getModernBar();
            Array.from(row.children).forEach((child) => {
                if (child === top || child === bar || child.matches('button, a, [role="button"], style, script')) {
                    return;
                }
                const visible = Array.from(child.children).some((el) => !el.classList.contains('customTabsHidden')
                    && el.tagName !== 'STYLE' && el.tagName !== 'SCRIPT');
                // A wrapper that stretches (Jellyfin's own icon group) is what
                // pushes the icons right, so it stays even when empty
                const empty = !visible && !child.textContent.trim()
                    && getComputedStyle(child).flexGrow === '0';
                if (empty) {
                    child.classList.add('customTabsEmptyWrapper');
                } else if (child.classList.contains('customTabsEmptyWrapper')) {
                    child.classList.remove('customTabsEmptyWrapper');
                }
            });

            // The user menu goes after the last item on the header's top row.
            // Some pages get a second row in the header (e.g. another plugin's
            // breadcrumb trail, "Shows / Series / Season"), which the user
            // menu must stay above, so the end of the toolbar is not enough.
            const shown = (el) => el !== top && el.tagName !== 'STYLE' && el.tagName !== 'SCRIPT'
                && el.getClientRects().length > 0;
            this.placeBreadcrumbs(row, top);
            const others = Array.from(row.children).filter((el) => shown(el) && !el.matches(this.breadcrumbSelector));
            const menuButton = others.find((el) => this.isHeaderMenuButton(el));
            const reference = menuButton || others[0];
            if (reference) {
                const line = reference.getBoundingClientRect();
                const onTopRow = (el) => {
                    const box = el.getBoundingClientRect();
                    return box.top < line.bottom && box.bottom > line.top;
                };
                // The icons belong on the top row too. While they don't fit (see
                // wideIconsToKeep) they can drop below it for a moment, and moving
                // the user menu away from them then would keep them there
                const last = others.slice().reverse()
                    .find((el) => onTopRow(el) || el.classList.contains('customTabsIconGroup'));
                if (last) {
                    let previous = top.previousElementSibling;
                    while (previous && !shown(previous)) {
                        previous = previous.previousElementSibling;
                    }
                    if (previous !== last) {
                        last.after(top);
                    }
                }
            }
            top.classList.add('customTabsPinnedRight');
            this.mirrorHeaderInset(row, userMenu);
        },

        breadcrumbSelector: '.kefinTweaks-breadcrumbs-wrapper',

        // KefinTweaks adds its breadcrumbs at the very end of the header,
        // where they wrap onto a second row. When a theme keeps the header on
        // one row they end up beside the user menu instead. Between the icons and the user menu they'd be
        // taken for the icon row by plugins that look for it there (Jellyfin
        // Enhanced), so on a single row they go right after the tabs.
        placeBreadcrumbs: function(row, userItem) {
            const trail = row.querySelector(':scope > ' + this.breadcrumbSelector);
            if (!trail || !trail.getClientRects().length) {
                return;
            }
            const bar = this.getModernBar();
            const first = Array.from(row.children).find((el) => el !== trail && el !== userItem && el.getClientRects().length > 0);
            if (!first) {
                return;
            }
            const line = first.getBoundingClientRect();
            const onTopRow = (el) => {
                const box = el.getBoundingClientRect();
                return box.top < line.bottom && box.bottom > line.top;
            };
            const start = bar && bar.parentElement === row ? bar : first;
            const oneRow = getComputedStyle(row).flexWrap === 'nowrap' || (onTopRow(trail) && onTopRow(userItem));
            if (oneRow && trail.previousElementSibling !== start) {
                start.after(trail);
            } else if (!oneRow && trail !== row.lastElementChild) {
                row.appendChild(trail);
            }
            trail.classList.toggle('customTabsInlineTrail', oneRow);
        },

        // Jellyfin pads the home header's sides by 3.3% of the window, but
        // the menu button on the left can end up much nearer the edge than
        // that (themes, other plugins), leaving the profile picture visibly
        // further in on the right. The right padding is set so the profile
        // picture is as far from the right edge as the menu icon is from the
        // left. Without a menu button the header is left alone.
        mirrorHeaderInset: function(row, userMenu) {
            // Desktop only: phones and narrow windows (the scrolling icon row,
            // see ensureIconStyles) keep Jellyfin's spacing
            const narrow = window.innerWidth <= 1100
                || document.documentElement.classList.contains('layout-mobile')
                || document.body.classList.contains('layout-mobile');
            const menuButton = narrow ? null : Array.from(row.children).find((el) => this.isHeaderMenuButton(el));
            if (!menuButton || !menuButton.offsetWidth || !userMenu.offsetWidth) {
                if (row.dataset.ctInset) {
                    row.style.removeProperty('padding-right');
                    delete row.dataset.ctInset;
                }
                return;
            }

            const glyph = menuButton.querySelector('svg, .material-icons') || menuButton;
            const rowBox = row.getBoundingClientRect();
            const userBox = userMenu.getBoundingClientRect();
            // Only when the profile picture is on the menu button's line
            if (Math.abs(userBox.top - menuButton.getBoundingClientRect().top) > menuButton.offsetHeight) {
                return;
            }

            const leftGap = glyph.getBoundingClientRect().left - rowBox.left;
            const rightGap = rowBox.right - userBox.right;
            if (Math.abs(leftGap - rightGap) < 1) {
                return;
            }

            const padding = parseFloat(getComputedStyle(row).paddingRight) || 0;
            const wanted = Math.max(0, Math.round(padding + leftGap - rightGap));
            row.style.setProperty('padding-right', wanted + 'px', 'important');
            row.dataset.ctInset = String(wanted);

            if (!this.insetResizeWatched) {
                this.insetResizeWatched = true;
                window.addEventListener('resize', () => {
                    // Start again from Jellyfin's own padding at the new width
                    document.querySelectorAll('[data-ct-inset]').forEach((el) => {
                        el.style.removeProperty('padding-right');
                        delete el.dataset.ctInset;
                    });
                    this.scheduleModernSync();
                    // once the resize has settled (no polling, one short timer)
                    window.clearTimeout(this.strayMoreTimer);
                    this.strayMoreTimer = window.setTimeout(() => this.hideStrayMore(), 250);
                });
            }
        },

        // After a resize Jellyfin can leave its "More" button showing with no
        // tabs beside it (a reload doesn't show it). Without the tab bar there is
        // nothing for it to hold, so it is hidden until the tab bar is back.
        hideStrayMore: function() {
            const toolbar = document.querySelector('.MuiAppBar-root .MuiToolbar-root');
            const more = toolbar && toolbar.querySelector('[aria-controls="user-view-overflow-menu"]');
            if (!more) {
                return;
            }
            const hasTabs = !!toolbar.querySelector(':scope > .MuiStack-root');
            const hidden = more.style.display === 'none';
            if (!hasTabs && !hidden) {
                more.style.display = 'none';
            } else if (hasTabs && hidden) {
                more.style.removeProperty('display');
            }
        },

        // An icon button rather than a tab link: tab links (and the logo) are
        // text links, while header icons are buttons or icon-button links
        isIconControl: function(el) {
            if (el.id && (el.id.indexOf('customTabButton_') === 0 || el.id.indexOf('customTabDrawerButton_') === 0)) {
                return false;
            }
            return el.tagName === 'BUTTON'
                || el.matches('.MuiIconButton-root, .headerButton, [role="button"]');
        },

        // The back button the modern header shows on pages other than home
        isHeaderBackButton: function(el) {
            if (el.querySelector('svg[data-testid="ArrowBackIcon"], svg[data-testid="ArrowBackIosIcon"], svg[data-testid="ArrowBackIosNewIcon"]')) {
                return true;
            }
            const label = (this.ownName(el, 'aria-label') || this.ownName(el, 'title')).trim();
            return /^(go )?back$/i.test(label);
        },

        isHomeLink: function(el) {
            const link = el.tagName === 'A' ? el : el.querySelector('a');
            const href = (link && link.getAttribute('href')) || '';
            return /^#\/home(\.html)?\/?$/.test(href);
        },

        // The server logo / home link: a link to the home page with no tab
        // selected, or one showing an image
        isHeaderLogo: function(el) {
            const link = el.tagName === 'A' ? el : el.querySelector('a');
            const href = (link && link.getAttribute('href')) || '';
            return /^#\/home(\.html)?\/?$/.test(href) || !!el.querySelector('img');
        },

        // Orders built-in and custom tabs together by the numbered list on
        // the settings page. Anything unlisted at the very start of the bar,
        // such as the server logo / home link next to the menu button, stays
        // locked there; other tabs it does not mention (e.g. a library added
        // since) go after the listed ones. React does not
        // re-sort nodes that only moved, and the observer re-applies this
        // after any re-render.
        arrangeTabs: function(container, selector) {
            const isOurs = (el) => el.matches(selector) || !!el.querySelector(selector);
            const children = Array.from(container.children);

            // Tabs switched off or changed on the settings page. The header
            // and the side menu (drawer) each have their own hidden list; in
            // the drawer it covers custom tabs too.
            const isDrawer = container.tagName === 'UL' || container.classList.contains('MuiList-root');
            const hidden = (isDrawer ? this.hiddenDrawerTabs : this.hiddenTabs) || [];
            children.forEach((el) => {
                if (isOurs(el)) {
                    // Custom tabs can be left out of the header or the drawer
                    const customKey = this.tabKey(el, selector);
                    el.classList.toggle('customTabsHidden', !!customKey && hidden.indexOf(customKey) !== -1);
                    return;
                }
                const key = this.tabKey(el, selector);
                this.applyStockOverride(el, isDrawer);
                el.classList.toggle('customTabsHidden', !!key && hidden.indexOf(key) !== -1);
            });

            if (!children.some(isOurs)) {
                return;
            }

            if (!this.tabOrder || !this.tabOrder.length) {
                this.keepLast(container, selector);
                return;
            }

            const rank = new Map(this.tabOrder.map((key, i) => [String(key).toLowerCase(), i]));
            const locked = [];
            const ranked = [];
            const unrankedNative = [];
            const unrankedOurs = [];
            children.forEach((el, position) => {
                const key = this.tabKey(el, selector);
                const r = key ? rank.get(key) : undefined;
                if (r === undefined && !isOurs(el) && (locked.length === position || this.isHeaderLogo(el))) {
                    locked.push(el);
                } else if (r !== undefined) {
                    ranked.push({ el, r, position });
                } else if (isOurs(el)) {
                    unrankedOurs.push(el);
                } else {
                    unrankedNative.push(el);
                }
            });

            ranked.sort((a, b) => a.r - b.r || a.position - b.position);
            const desired = locked.concat(ranked.map((entry) => entry.el), unrankedNative, unrankedOurs);
            if (desired.every((el, i) => children[i] === el)) {
                return;
            }

            desired.forEach((el, i) => {
                const current = container.children[i];
                if (current !== el) {
                    container.insertBefore(el, current);
                }
            });
        },

        // React reconciles its own children back in around anything we append,
        // which leaves our tab sitting in the middle of the native links. Put
        // it back at the end whenever that happens.
        keepLast: function(container, selector) {
            const ours = Array.from(container.children)
                .filter((el) => el.matches(selector) || el.querySelector(selector));

            if (!ours.length) {
                return;
            }

            const tail = Array.from(container.children).slice(-ours.length);
            if (ours.some((el, i) => tail[i] !== el)) {
                ours.forEach((el) => container.appendChild(el));
            }
        },

        cloneModernTab: function(template, config, index, id) {
            const tab = template.cloneNode(true);
            tab.id = id;
            this.decorateModernTab(tab, config, index);
            return tab;
        },

        // The drawer is a labelled list with room to spare, so it always keeps
        // the text; HideTitle only applies to the header bar.
        decorateModernTab: function(link, config, index, isDrawer) {
            link.setAttribute('href', `#/home?tab=${index + 2}`);
            link.removeAttribute('aria-current');

            const icon = this.buildTabIcon(config);
            const showText = isDrawer || this.shouldShowText(config, icon);
            this.setModernLabel(link, showText ? config.Title : '');

            // Drop the cloned tab's own icon, but reuse MUI's icon slot for
            // ours so it picks up the native spacing and sizing.
            link.querySelectorAll('svg').forEach((svg) => svg.remove());
            const slot = link.querySelector('.MuiButton-startIcon, .MuiListItemIcon-root');

            if (icon && slot) {
                slot.replaceChildren(icon);
                if (!showText) {
                    slot.style.margin = '0';
                }
            } else {
                if (slot) {
                    slot.remove();
                }
                if (icon) {
                    link.insertBefore(icon, link.firstChild);
                }
            }

            if (!showText) {
                link.setAttribute('aria-label', config.Title);
                link.setAttribute('title', config.Title);
            }
        },

        // The header button keeps its label in a trailing text node; the drawer
        // item keeps it inside MuiListItemText.
        setModernLabel: function(link, title) {
            const textNode = Array.from(link.childNodes).reverse()
                .find((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== '');

            if (textNode) {
                textNode.textContent = title;
                return;
            }

            const span = link.querySelector('.MuiListItemText-root span, .MuiListItemText-primary, .MuiTypography-root');
            if (span) {
                span.textContent = title;
                return;
            }

            link.appendChild(document.createTextNode(title));
        },

        // Tab 0 is Home and tab 1 is Favourites, so custom tabs start at 2.
        // React renders nothing for those, which leaves <main> free for us.
        getModernTabIndex: function() {
            const match = /#\/home(?:\.html)?\?(?:.*&)?tab=(\d+)/.exec(window.location.hash);
            if (!match) {
                return null;
            }

            const index = parseInt(match[1], 10) - 2;
            return (index >= 0 && this.configs && index < this.configs.length) ? index : null;
        },

        renderModernContent: function() {
            const main = document.querySelector('main');
            if (!main) {
                return;
            }

            const index = this.getModernTabIndex();
            const existing = main.querySelector('[id^="customTab_"]');

            if (index === null) {
                if (existing) {
                    existing.remove();
                }
                main.classList.remove('customTabActive');
                this.setModernSelected(null);
                return;
            }

            // React still renders the home rows underneath, so hide everything
            // in <main> that is not ours while a custom tab is open.
            main.classList.add('customTabActive');

            const wantedId = `customTab_${index}`;
            if (existing && existing.id === wantedId) {
                this.setModernSelected(index);
                return;
            }

            if (existing) {
                existing.remove();
            }

            const content = document.createElement('div');
            content.id = wantedId;
            content.setAttribute('data-index', index + 2);
            this.setInnerHTMLWithScripts(content, this.configs[index].ContentHtml || '');
            main.appendChild(content);
            this.setModernSelected(index);
            console.debug(`CustomTabs: Rendered ${wantedId} into main`);
        },

        setModernSelected: function(index) {
            document.querySelectorAll('[id^="customTabButton_"], [id^="customTabDrawerButton_"], [id^="customTabHeaderButton_"]').forEach((link) => {
                const own = parseInt(link.id.replace(/\D+/g, ''), 10);
                if (index !== null && own === index) {
                    link.setAttribute('aria-current', 'page');
                } else {
                    link.removeAttribute('aria-current');
                }
            });
        },

        // Render content into tab divs, properly executing <script> tags
        renderTabContent: function() {
            if (!this.tabConfigs) return;

            Object.keys(this.tabConfigs).forEach((tabContentId) => {
                let tabDiv = document.getElementById(tabContentId);
                if (!tabDiv) {
                    tabDiv = this.ensureContentDiv(tabContentId);
                    if (!tabDiv) return;
                }

                // Navigation can replace a panel while reusing its ID.
                if (this.renderedTabs.has(tabDiv)) return;

                const config = this.tabConfigs[tabContentId];
                this.setInnerHTMLWithScripts(tabDiv, config.ContentHtml || '');
                this.renderedTabs.add(tabDiv);
                console.debug(`CustomTabs: Rendered content for ${tabContentId}`);
            });
        },

        // If the serve-time-injected content div is missing (e.g. browser
        // cached an old home-html chunk), create it on the fly.
        ensureContentDiv: function(tabContentId) {
            const index = parseInt(tabContentId.replace('customTab_', ''), 10);
            const contentDiv = document.createElement('div');
            contentDiv.id = tabContentId;
            contentDiv.className = 'tabContent pageTabContent';
            contentDiv.setAttribute('data-index', index + 2);

            const anchor = document.getElementById('favoritesTab');
            if (anchor && anchor.parentNode) {
                anchor.parentNode.insertBefore(contentDiv, anchor.nextSibling);
                console.debug(`CustomTabs: Created missing content div ${tabContentId} after favoritesTab`);
                return contentDiv;
            }

            const slider = document.querySelector('.emby-tabs-slider');
            const page = slider ? slider.closest('.page') : null;
            if (page) {
                page.appendChild(contentDiv);
                console.debug(`CustomTabs: Created missing content div ${tabContentId} (fallback to page)`);
                return contentDiv;
            }
            return null;
        },

        // Set innerHTML but properly execute <script> tags
        setInnerHTMLWithScripts: function(element, html) {
            element.innerHTML = html;

            const scripts = element.querySelectorAll('script');
            scripts.forEach((oldScript) => {
                const newScript = document.createElement('script');

                for (let i = 0; i < oldScript.attributes.length; i++) {
                    const attr = oldScript.attributes[i];
                    newScript.setAttribute(attr.name, attr.value);
                }

                if (oldScript.textContent) {
                    newScript.textContent = oldScript.textContent;
                }

                oldScript.parentNode.replaceChild(newScript, oldScript);
            });
        }
    };

    // --- Event Listeners to Handle Navigation ---

    // Initial setup when the page is first loaded
    if (document.readyState === 'loading') {
        document.addEventListener("DOMContentLoaded", () => window.customTabsPlugin.init());
    } else {
        window.customTabsPlugin.init();
    }

    // A single handler for all navigation-style events
    const handleNavigation = () => {
        console.debug('CustomTabs: Navigation detected, re-initializing after delay');
        window.customTabsPlugin.updateSignedOut();
        // Delay helps ensure the DOM has settled after navigation
        setTimeout(() => {
            window.customTabsPlugin.init();
        }, 800);
    };

    // Standard browser navigation (back/forward buttons)
    window.addEventListener("popstate", handleNavigation);

    // The modern layout routes through the hash, so react to it immediately
    // rather than waiting for the delayed handler above.
    window.addEventListener("hashchange", () => {
        if (window.customTabsPlugin.isModernLayout()) {
            window.customTabsPlugin.syncModern();
        }
    });

    // Mobile-specific events that can signify a page change
    window.addEventListener("pageshow", handleNavigation);
    window.addEventListener("focus", handleNavigation);

    // Monkey-patch history API to detect navigation
    const originalPushState = history.pushState;
    history.pushState = function() {
        originalPushState.apply(history, arguments);
        handleNavigation();
    };

    const originalReplaceState = history.replaceState;
    history.replaceState = function() {
        originalReplaceState.apply(history, arguments);
        handleNavigation();
    };

    // Handle tab visibility changes (e.g., user switches to another tab and back)
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) {
            console.debug('CustomTabs: Page became visible, checking for tabs');
            setTimeout(() => window.customTabsPlugin.init(), 300);
        }
    });

    // Handle touch events which can also trigger navigation on mobile
    let touchNavigation = false;
    document.addEventListener("touchstart", () => {
        touchNavigation = true;
    });

    document.addEventListener("touchend", () => {
        if (touchNavigation) {
            setTimeout(() => window.customTabsPlugin.init(), 1000);
            touchNavigation = false;
        }
    });

    window.customTabsPlugin.startDomGuard();
    window.customTabsPlugin.updateSignedOut();
    window.addEventListener('hashchange', () => window.customTabsPlugin.updateSignedOut());
    window.customTabsPlugin.startServerName();
    window.customTabsPlugin.startLogoHome();
    window.customTabsPlugin.startPhoneMore();
    window.customTabsPlugin.startLeftMore();
    window.customTabsPlugin.startHeaderFade();
    window.customTabsPlugin.startEarly();
    console.log('CustomTabs: Plugin setup complete');
}
