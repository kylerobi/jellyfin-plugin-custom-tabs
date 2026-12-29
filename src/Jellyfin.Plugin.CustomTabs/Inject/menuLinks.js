/*
 * Menu links: shows a link's image in place of its Material icon in the web client's menus, and (if set)
 * shows the links in the same group as Home and Favorites, keeps them out of the top bar unless asked, and adds them
 * to the menu that KefinTweaks' desktop menu button builds.
 * The links themselves come from config.json, which Jellyfin's own menu code draws. The server only gives them to
 * signed-in users, so this script sends the user's token along with that request. For the rest it only adds a
 * stylesheet: it never adds, removes or changes elements in the menu, so other scripts and themes that redraw
 * the menu can't make the image blink, and the image is there the moment Jellyfin draws the link.
 */
(function () {
    'use strict';
    // The same name as in the Custom Menu Links plugin this came from, so only one of the two ever runs
    if (window.__customMenuLinks) return;
    window.__customMenuLinks = {};

    var me = document.currentScript || document.querySelector('script[data-custom-menu-links]');
    var src = me && me.src ? me.src : '';
    var at = src.indexOf('/CustomTabs/menuLinks.js');
    var base = at >= 0 ? src.substring(0, at) : '';
    var STORE = 'customMenuLinks.mask.v1:';
    var style = null;
    var links = [];
    var join = false;
    var masks = {};

    function resolve(url) {
        return url.indexOf('CustomTabs/Images/') === 0 ? base + '/' + url : url;
    }

    // A value for a CSS string: quoted, with quotes, backslashes and line breaks escaped.
    function cssString(s) {
        return '"' + String(s).replace(/[\\"]/g, '\\$&').replace(/[\r\n\f]/g, ' ') + '"';
    }

    function cssUrl(u) {
        return 'url(' + cssString(u) + ')';
    }

    // Jellyfin's icon inside a link: the classic drawer's icon span, the newer layout's list icon and its top bar
    // button icon. The image is drawn as the icon's background (or as a mask filled with the text colour), and the
    // icon's own glyph is hidden.
    function rules(link) {
        var a = 'a[href=' + cssString(link.Url) + ']';
        var icon = [
            a + ' .navMenuOptionIcon',
            a + ' .MuiListItemIcon-root > .material-icons',
            a + ' .MuiListItemIcon-root > .MuiIcon-root',
            a + ' .MuiListItemIcon-root > .MuiSvgIcon-root',
            a + ' .MuiButton-startIcon > .material-icons',
            a + ' .MuiButton-startIcon > .MuiIcon-root',
            a + ' .MuiButton-startIcon > .MuiSvgIcon-root'
        ].join(',');
        var url = resolve(link.ImageUrl);
        var box = 'display:inline-block!important;width:24px!important;height:24px!important;min-width:24px!important;'
            + 'font-size:0!important;line-height:0!important;overflow:hidden!important;';
        var look;
        if (link.TintImage) {
            var mask = cssUrl(masks[url] || url);
            look = 'background:currentColor!important;'
                + '-webkit-mask:' + mask + ' center/contain no-repeat!important;mask:' + mask + ' center/contain no-repeat!important;';
        } else {
            look = 'background:' + cssUrl(url) + ' center/contain no-repeat!important;color:transparent!important;';
        }
        return icon + '{' + box + look + '}'
            + a + ' .navMenuOptionIcon::before,' + a + ' .navMenuOptionIcon::after{content:none!important;display:none!important;}'
            + a + ' .MuiSvgIcon-root > *{display:none!important;}';
    }

    // The newer layout's sidebar puts menu links in their own list between two dividers. Joining them to the list
    // with Home and Favorites (and anything other add-ons put there) hides the divider and spacing between them.
    function joinRules() {
        if (!join || !links.length) return '';
        var any = ':is(' + links.map(function (l) { return 'a[href=' + cssString(l.Url) + ']'; }).join(',') + ')';
        return 'hr.MuiDivider-root:has(+ .MuiList-root ' + any + '){display:none!important;}'
            + '.MuiList-root:has(' + any + '){padding-top:0!important;}'
            + '.MuiList-root:has(+ hr.MuiDivider-root + .MuiList-root ' + any + '){padding-bottom:0!important;}';
    }

    // The web client also lists menu links as buttons in its top bar. A link stays out of it unless it has "Show in the top bar" on.
    function headerRules() {
        return links.filter(function (l) { return !l.ShowInHeader; }).map(function (l) {
            return '.MuiAppBar-root a[href=' + cssString(l.Url) + ']{display:none!important;}';
        }).join('\n');
    }

    function render() {
        if (!style) {
            style = document.createElement('style');
            style.setAttribute('data-custom-menu-links', '');
            (document.head || document.documentElement).appendChild(style);
        }
        var css = links.filter(function (l) { return l.ImageUrl; }).map(rules).join('\n') + '\n' + joinRules() + '\n' + headerRules();
        if (style.textContent !== css) style.textContent = css;
    }

    // Redraws an image in one colour while keeping its detail: light parts get the full colour, dark parts a faded one,
    // transparent parts stay clear. A one-colour image (such as a black silhouette) has its whole shape filled in.
    // Resolves with a data URL, or null if the image can't be read (another site that doesn't allow it), when its
    // plain shape is used instead. Same method as addCustomTabs.js.
    function tintMask(url) {
        return new Promise(function (done) {
            var img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = function () {
                try {
                    var max = 128;
                    var nw = img.naturalWidth || max, nh = img.naturalHeight || max;
                    var scale = Math.min(1, max / Math.max(nw, nh)) || 1;
                    var w = Math.max(1, Math.round(nw * scale)), h = Math.max(1, Math.round(nh * scale));
                    var canvas = document.createElement('canvas');
                    canvas.width = w;
                    canvas.height = h;
                    var ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, w, h);
                    var image = ctx.getImageData(0, 0, w, h);
                    var px = image.data, levels = [], i;
                    for (i = 0; i < px.length; i += 4) {
                        if (px[i + 3] > 25) levels.push((0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255);
                    }
                    if (!levels.length) { done(null); return; }
                    levels.sort(function (a, b) { return a - b; });
                    var low = levels[Math.floor(levels.length * 0.02)];
                    var high = levels[Math.floor(levels.length * 0.98)];
                    var range = high - low;
                    var detailed = range > 0.12;
                    for (i = 0; i < px.length; i += 4) {
                        var strength = 1;
                        if (detailed) {
                            var level = (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
                            strength = 0.28 + 0.72 * Math.min(1, Math.max(0, (level - low) / range));
                        }
                        px[i + 3] = Math.round(px[i + 3] * strength);
                        px[i] = px[i + 1] = px[i + 2] = 0;
                    }
                    ctx.putImageData(image, 0, 0);
                    done(canvas.toDataURL('image/png'));
                } catch (e) {
                    done(null);
                }
            };
            img.onerror = function () { done(null); };
            img.src = url;
        });
    }

    // Tint masks are kept between visits, so a tinted image shows in its final look straight away.
    function storedMask(url) {
        try { return localStorage.getItem(STORE + url); } catch (e) { return null; }
    }

    function storeMask(url, mask) {
        try { localStorage.setItem(STORE + url, mask); } catch (e) { /* storage full or blocked: work it out next time */ }
    }

    // Signed out: the images' addresses don't stay behind in this browser.
    function forgetMasks() {
        masks = {};
        try {
            Object.keys(localStorage).forEach(function (key) {
                if (key.indexOf(STORE) === 0) localStorage.removeItem(key);
            });
        } catch (e) { /* storage blocked: nothing was kept */ }
    }

    // KefinTweaks' desktop menu button ("hamburgerMenu") opens a menu it builds itself, which only has Home, Favorites
    // and the libraries, so Jellyfin's custom links never reach it. Kefin makes that menu fresh each time it opens
    // and removes it when it closes, so the links are added once to each new copy, as it appears.
    var KEFIN = 'data-kefin-desktop-drawer';

    function iconFor(link) {
        var span = document.createElement('span');
        span.setAttribute('aria-hidden', 'true');
        if (link.ImageUrl) {
            var url = resolve(link.ImageUrl);
            span.style.cssText = 'display:inline-block;width:24px;height:24px;';
            if (link.TintImage) {
                var mask = cssUrl(masks[url] || url);
                span.style.background = 'currentColor';
                span.style.webkitMask = mask + ' center/contain no-repeat';
                span.style.mask = mask + ' center/contain no-repeat';
            } else {
                span.style.background = cssUrl(url) + ' center/contain no-repeat';
            }
        } else {
            span.className = 'material-icons';
            span.style.fontSize = '24px';
            span.textContent = /^[a-z0-9_]{1,64}$/.test(link.Icon || '') ? link.Icon : 'link';
        }
        return span;
    }

    function addToKefinDrawer(drawer) {
        if (!links.length || drawer.hasAttribute('data-custom-menu-links')) return;
        var list = drawer.querySelector('ul');
        if (!list) return;
        var items = list.querySelectorAll(':scope > li');
        var template = null;
        for (var i = items.length - 1; i >= 0; i--) {
            if (!items[i].querySelector('h6')) { template = items[i]; break; }
        }
        if (!template) return;
        drawer.setAttribute('data-custom-menu-links', '');
        links.forEach(function (link) {
            var li = template.cloneNode(true);
            var a = li.querySelector('a');
            if (!a) return;
            li.removeAttribute('data-custom-menu-links');
            [li, a].forEach(function (e) {
                e.removeAttribute('aria-current');
                e.classList.remove('Mui-selected', 'navMenuOption-selected');
            });
            a.setAttribute('href', link.Url);
            a.setAttribute('target', '_blank');
            a.setAttribute('rel', 'noopener noreferrer');
            var text = a.querySelector('span:not(.material-icons)') || a.querySelector('p');
            if (text) text.textContent = link.Name;
            var wrap = a.firstElementChild;
            if (wrap) {
                while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
                wrap.appendChild(iconFor(link));
            }
            a.addEventListener('click', function () {
                setTimeout(function () {
                    var backdrop = drawer.querySelector('.MuiBackdrop-root');
                    if (backdrop) backdrop.click();
                }, 0);
            });
            list.appendChild(li);
        });
    }

    var watching = false;

    function watchKefinDrawer() {
        if (watching) return;
        watching = true;
        var existing = document.querySelectorAll('[' + KEFIN + ']');
        for (var i = 0; i < existing.length; i++) addToKefinDrawer(existing[i]);
        // Only the direct children of <body>: that is where Kefin puts its menu.
        new MutationObserver(function (records) {
            records.forEach(function (r) {
                r.addedNodes.forEach(function (n) {
                    if (n.nodeType === 1 && n.hasAttribute && n.hasAttribute(KEFIN)) addToKefinDrawer(n);
                });
            });
        }).observe(document.body, { childList: true });
    }

    function applyLinks(list) {
        // Older versions answered with the list of image links only.
        var all = Array.isArray(list) ? list : (list && Array.isArray(list.Links) ? list.Links : []);
        join = !Array.isArray(list) && !!(list && list.JoinMainSection);
        links = all.filter(function (l) { return l && l.Url; });
        var pending = [];
        links.forEach(function (l) {
            if (!l.ImageUrl || !l.TintImage) return;
            var url = resolve(l.ImageUrl);
            var saved = storedMask(url);
            if (saved) masks[url] = saved;
            else pending.push(url);
        });
        if (links.length || style) render();
        if (!links.length) return;
        if (document.body) watchKefinDrawer();
        else document.addEventListener('DOMContentLoaded', watchKefinDrawer);
        // Work out new tint masks once, then update the stylesheet (the menu itself is never touched).
        pending.forEach(function (url) {
            tintMask(url).then(function (mask) {
                if (!mask || !token) return;
                masks[url] = mask;
                storeMask(url, mask);
                render();
            });
        });
    }

    // ---- Only for signed-in users ----
    // The server leaves the links out of config.json unless the request carries a signed-in user's token. The web client
    // asks for that file without one, so it is added here. The web client reads the file once, when the page
    // opens; when someone signs in or out later, the list it already holds is filled or emptied.
    var CREDENTIALS = 'jellyfin_credentials';
    var token = '';
    var lastCredentials = null;
    var signedInAt = 0;
    var menus = [];
    var menuItems = null;

    function normal(address) {
        return String(address || '').trim().replace(/\/+$/, '').toLowerCase();
    }

    // The saved sign-in for this server only: the web client can also know other servers.
    function savedToken() {
        try {
            var saved = JSON.parse(localStorage.getItem(CREDENTIALS) || '{}');
            var here = normal(base || location.origin);
            var mine = (saved.Servers || []).filter(function (s) {
                return s && s.AccessToken && [s.ManualAddress, s.LocalAddress, s.RemoteAddress].some(function (a) { return normal(a) === here; });
            });
            return mine.length ? mine[0].AccessToken : '';
        } catch (e) {
            return '';
        }
    }

    function authorization(t) {
        return 'MediaBrowser Token="' + encodeURIComponent(t) + '"';
    }

    function isConfigJson(url) {
        try {
            var u = new URL(url, document.baseURI);
            return u.origin === location.origin && /\/web\/config\.json$/i.test(u.pathname);
        } catch (e) {
            return false;
        }
    }

    function fill(list) {
        if (!menuItems) return;
        list.length = 0;
        menuItems.forEach(function (item) { list.push(item); });
    }

    var nativeFetch = window.fetch;

    function getJson(path, t) {
        return nativeFetch.call(window, base + path, { cache: 'no-store', headers: { Authorization: authorization(t) } })
            .then(function (r) { return r.ok ? r.text() : 'null'; })
            .then(function (text) { return JSON.parse(text); });
    }

    // Someone signed in or out while the page was open.
    function userChanged(now) {
        token = now;
        if (!now) {
            menuItems = [];
            menus.forEach(fill);
            applyLinks([]);
            forgetMasks();
            return Promise.resolve();
        }
        return Promise.all([
            getJson('/web/config.json', now).then(function (config) {
                if (token !== now || !config || !Array.isArray(config.menuLinks)) return;
                menuItems = config.menuLinks;
                menus.forEach(fill);
            }),
            loadLinks(now)
        ]).catch(function () { /* the links show after the next page load */ });
    }

    function loadLinks(t) {
        return getJson('/CustomTabs/MenuLinks', t).then(function (list) {
            if (token === t && list) applyLinks(list);
        });
    }

    function checkUser() {
        var raw = null;
        try { raw = localStorage.getItem(CREDENTIALS); } catch (e) { /* storage blocked */ }
        if (raw === lastCredentials) return;
        var now = savedToken();
        // Just signed in: the web client saves the sign-in a moment later.
        if (!now && Date.now() - signedInAt < 10000) return;
        signedInAt = 0;
        lastCredentials = raw;
        if (now !== token) userChanged(now);
    }

    function hookWebClient() {
        var open = XMLHttpRequest.prototype.open;
        var send = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function (method, url) {
            this.__customMenuLinks = isConfigJson(url);
            return open.apply(this, arguments);
        };
        XMLHttpRequest.prototype.send = function () {
            if (this.__customMenuLinks && token) {
                try { this.setRequestHeader('Authorization', authorization(token)); } catch (e) { /* already set */ }
            }
            return send.apply(this, arguments);
        };

        // Remember the lists the web client read from config.json, so they can be changed later.
        var json = Response.prototype.json;
        Response.prototype.json = function () {
            return json.apply(this, arguments).then(function (value) {
                if (value && Array.isArray(value.menuLinks) && Array.isArray(value.themes)) {
                    menus.push(value.menuLinks);
                    fill(value.menuLinks);
                }
                return value;
            });
        };

        // On signing in, have the links ready before the web client goes on to the home page.
        window.fetch = function (input) {
            var answer = nativeFetch.apply(this, arguments);
            var url = String(input && input.url || input || '');
            if (!/\/users\/authenticate(byname|withquickconnect)\b/i.test(url)) return answer;
            return answer.then(function (response) {
                if (!response.ok) return response;
                return response.clone().json().then(function (result) {
                    if (!result || !result.AccessToken || url.toLowerCase().indexOf(normal(base) + '/') !== 0) return;
                    signedInAt = Date.now();
                    return Promise.race([
                        userChanged(result.AccessToken),
                        new Promise(function (done) { setTimeout(done, 1500); })
                    ]);
                }).then(function () { return response; }, function () { return response; });
            });
        };
    }

    // For the settings page: takes over saved changes without a page load
    window.__customMenuLinks.refresh = function () {
        return token ? userChanged(token) : Promise.resolve();
    };

    hookWebClient();
    try { lastCredentials = localStorage.getItem(CREDENTIALS); } catch (e) { /* storage blocked */ }
    token = savedToken();
    if (token) loadLinks(token).catch(function () { /* no images: Material icons stay */ });
    else forgetMasks();
    setInterval(checkUser, 1000);
})();
