/*!
 * Sign in with Stuffnest - browser SDK  (v1.0.0)
 * Drop this on any website. No dependencies.
 *
 *   StuffnestSignIn.init({ clientId: "sn_...", signInUrl: "https://YOUR-SITE/signin.html" });
 *   const { token, nonce } = await StuffnestSignIn.signIn();   // popup
 *   // send `token` (and `nonce`) to YOUR server, which verifies it. Never trust it in the browser.
 *
 * Full docs: signin-docs.html
 */
(function (global) {
  "use strict";
  var cfg = null;
  var PENDING_KEY = "stuffnest:pending";

  function err(code, message) { var e = new Error(message || code); e.code = code; return e; }
  function rand(bytes) {
    var a = new Uint8Array(bytes || 16);
    (global.crypto || global.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }
  function need() { if (!cfg) throw err("not_initialized", "Call StuffnestSignIn.init({ clientId, signInUrl }) first."); }

  function init(o) {
    if (!o || !o.clientId || !o.signInUrl) throw err("bad_config", "init needs { clientId, signInUrl }.");
    var u = new URL(o.signInUrl, global.location.href);
    if (u.protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) throw err("bad_config", "signInUrl must be https.");
    cfg = { clientId: o.clientId, signInUrl: u.href, signInOrigin: u.origin };
    return api;
  }

  function buildUrl(extra) {
    var u = new URL(cfg.signInUrl);
    u.searchParams.set("client_id", cfg.clientId);
    Object.keys(extra).forEach(function (k) { u.searchParams.set(k, extra[k]); });
    return u.href;
  }

  /** Popup flow. Resolves { token, nonce, state, expiresIn } or rejects with err.code in:
   *  popup_blocked | popup_closed | access_denied | timeout | origin_not_allowed | unknown_client | ... */
  function signIn(opts) {
    need(); opts = opts || {};
    return new Promise(function (resolve, reject) {
      var state = rand(16), nonce = opts.nonce || rand(16);   // best: pass a nonce YOUR server issued and remembers
      if (nonce.length < 8 || nonce.length > 128) return reject(err("bad_nonce", "nonce must be 8-128 characters."));
      var w = 440, h = 680;
      var left = Math.max(0, global.screenX + (global.outerWidth - w) / 2), top = Math.max(0, global.screenY + (global.outerHeight - h) / 2);
      var popup = global.open(buildUrl({ origin: global.location.origin, state: state, nonce: nonce, mode: "popup" }), "stuffnest-signin",
        "popup=yes,width=" + w + ",height=" + h + ",left=" + left + ",top=" + top);
      if (!popup) return reject(err("popup_blocked", "The browser blocked the sign-in window. Call signIn() from a click, or use signInWithRedirect()."));

      var done = false, closedTimer, timeout;
      function finish(fn, val) {
        if (done) return; done = true;
        global.removeEventListener("message", onMsg); clearInterval(closedTimer); clearTimeout(timeout);
        try { popup.close(); } catch (e) {}
        fn(val);
      }
      function onMsg(e) {
        // Only the sign-in page we opened, for the exchange we started, is believed.
        if (e.origin !== cfg.signInOrigin || e.source !== popup) return;
        var d = e.data;
        if (!d || d.type !== "stuffnest:signin" || d.state !== state) return;
        if (d.error) return finish(reject, err(d.error, "Sign-in failed: " + d.error));
        if (!d.token || d.nonce !== nonce) return finish(reject, err("invalid_response"));
        finish(resolve, { token: d.token, nonce: nonce, state: state, expiresIn: d.expires_in || 300 });
      }
      global.addEventListener("message", onMsg);
      closedTimer = setInterval(function () { if (popup.closed) setTimeout(function () { finish(reject, err("popup_closed", "The sign-in window was closed.")); }, 400); }, 500);
      timeout = setTimeout(function () { finish(reject, err("timeout", "Sign-in took too long.")); }, 10 * 60 * 1000);
    });
  }

  /** Redirect flow (phones, strict popup blockers). Leaves the page; call handleRedirect() when it loads again. */
  function signInWithRedirect(opts) {
    need(); opts = opts || {};
    var state = rand(16), nonce = opts.nonce || rand(16);
    if (nonce.length < 8 || nonce.length > 128) throw err("bad_nonce", "nonce must be 8-128 characters.");
    var redirectUri = opts.redirectUri || (global.location.origin + global.location.pathname);
    try { global.sessionStorage.setItem(PENDING_KEY, JSON.stringify({ state: state, nonce: nonce })); } catch (e) { throw err("storage_unavailable"); }
    global.location.assign(buildUrl({ redirect_uri: redirectUri, state: state, nonce: nonce, mode: "redirect" }));
  }
  /** Call on page load. Returns { token, nonce } if we just came back from sign-in, null if not, and throws on failure. */
  function handleRedirect() {
    var hash = global.location.hash || "";
    if (hash.indexOf("stuffnest_") === -1) return null;
    var p = new URLSearchParams(hash.replace(/^#/, ""));
    var pending = null;
    try { pending = JSON.parse(global.sessionStorage.getItem(PENDING_KEY) || "null"); global.sessionStorage.removeItem(PENDING_KEY); } catch (e) {}
    try { global.history.replaceState(null, "", global.location.pathname + global.location.search); } catch (e) {}   // keep the token out of history
    if (!pending || p.get("state") !== pending.state) throw err("state_mismatch", "That sign-in response didn't match a request we made.");
    if (p.get("stuffnest_error")) throw err(p.get("stuffnest_error"));
    var token = p.get("stuffnest_token");
    if (!token) throw err("invalid_response");
    return { token: token, nonce: pending.nonce, state: pending.state };
  }

  /** Reads a token's claims WITHOUT verifying it. For display/debugging only. Verify on your server. */
  function decode(token) {
    try { var b = String(token).split(".")[0].replace(/-/g, "+").replace(/_/g, "/"); return JSON.parse(decodeURIComponent(escape(global.atob(b + "===".slice((b.length + 3) % 4))))); }
    catch (e) { return null; }
  }

  var STYLE_ID = "stuffnest-signin-style";
  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var s = document.createElement("style"); s.id = STYLE_ID;
    s.textContent =
      ".sn-btn{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:10px;cursor:pointer;padding:11px 20px 11px 12px;border-radius:999px;font:600 15px/1 system-ui,-apple-system,'Segoe UI',sans-serif;color:#fff;" +
      "background:linear-gradient(135deg,#7c6cff,#3ea6ff);box-shadow:inset 0 1px 0 rgba(255,255,255,.45),0 8px 22px rgba(90,100,255,.38);transition:transform .15s,box-shadow .15s}" +
      ".sn-btn:hover{transform:translateY(-1px);box-shadow:inset 0 1px 0 rgba(255,255,255,.5),0 12px 28px rgba(90,100,255,.5)}" +
      ".sn-btn:active{transform:scale(.98)}.sn-btn:focus-visible{outline:3px solid #ffb020;outline-offset:3px}.sn-btn[disabled]{opacity:.6;cursor:progress}" +
      ".sn-btn.sn-light{color:#14163a;background:#fff;box-shadow:0 0 0 1px rgba(20,22,58,.15),0 6px 18px rgba(20,22,58,.12)}" +
      ".sn-mark{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;background:rgba(255,255,255,.22);box-shadow:inset 0 1px 0 rgba(255,255,255,.5)}" +
      ".sn-light .sn-mark{background:linear-gradient(135deg,#7c6cff,#3ea6ff)}";
    document.head.appendChild(s);
  }
  /** Renders the official button into an element. opts: { theme:'dark'|'light', text, nonce:()=>string, onSuccess(result), onError(err) } */
  function renderButton(el, opts) {
    need(); opts = opts || {}; injectStyle();
    if (typeof el === "string") el = document.querySelector(el);
    var b = document.createElement("button"); b.type = "button";
    b.className = "sn-btn" + (opts.theme === "light" ? " sn-light" : "");
    b.innerHTML = '<span class="sn-mark"><svg width="12" height="15" viewBox="0 0 22 28" aria-hidden="true"><path d="M2 2 L2 22 L7.5 17.2 L11.2 25.5 L14.6 24 L11 15.8 L18.5 15.8 Z" fill="#ffb020" stroke="#1b1300" stroke-width="1.6" stroke-linejoin="round"/></svg></span>';
    var t = document.createElement("span"); t.textContent = opts.text || "Sign in with Stuffnest"; b.appendChild(t);
    b.addEventListener("click", function () {
      b.disabled = true;
      var run = function (n) {
        return signIn({ nonce: n }).then(function (r) { b.disabled = false; opts.onSuccess && opts.onSuccess(r); },
                                          function (e) { b.disabled = false; opts.onError && opts.onError(e); });
      };
      // Keep this synchronous when we can: browsers only allow the popup straight from a click.
      // So give nonce() a string you fetched ahead of time, not a Promise you fetch on click.
      var n = opts.nonce ? opts.nonce() : undefined;
      if (n && typeof n.then === "function") n.then(run, function (e) { b.disabled = false; opts.onError && opts.onError(e); });
      else run(n);
    });
    el.appendChild(b);
    return b;
  }

  var api = { init: init, signIn: signIn, signInWithRedirect: signInWithRedirect, handleRedirect: handleRedirect, decode: decode, renderButton: renderButton, version: "1.0.0" };
  global.StuffnestSignIn = api;
})(window);
