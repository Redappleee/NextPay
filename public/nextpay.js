(function (global) {
  function resolveUrl(options) {
    if (options.embedUrl) return options.embedUrl;
    if (options.checkoutUrl) {
      var u = new URL(options.checkoutUrl, global.location.href);
      u.searchParams.set('embed', '1');
      return u.toString();
    }
    if (options.id) {
      var script = document.currentScript || document.querySelector('script[src*="/nextpay.js"]');
      var base = script && script.src ? new URL(script.src).origin : global.location.origin;
      return base + '/checkout/' + encodeURIComponent(options.id) + '?embed=1';
    }
    throw new Error('NextPay.open requires checkoutUrl, embedUrl, or id.');
  }

  function open(options) {
    if (!options || typeof options !== 'object') throw new Error('NextPay.open requires an options object.');
    var src = resolveUrl(options);
    var expectedOrigin = new URL(src).origin;

    var overlay = document.createElement('div');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'NextPay Checkout');
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;background:rgba(15,23,42,0.58);display:flex;align-items:center;justify-content:center;padding:16px;backdrop-filter:blur(2px);';

    var frame = document.createElement('iframe');
    frame.src = src;
    frame.title = 'NextPay Checkout';
    frame.allow = 'payment';
    frame.style.cssText =
      'width:min(940px,100%);height:min(620px,92vh);border:0;border-radius:18px;background:transparent;box-shadow:0 24px 60px rgba(15,35,66,0.35);';

    overlay.appendChild(frame);
    document.body.appendChild(overlay);

    var previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function close(reason) {
      if (!overlay.parentNode) return;
      global.removeEventListener('message', onMessage);
      global.removeEventListener('keydown', onKeyDown);
      overlay.parentNode.removeChild(overlay);
      document.body.style.overflow = previousOverflow;
      if (reason === 'dismiss' && typeof options.onDismiss === 'function') options.onDismiss();
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') close('dismiss');
    }

    function onMessage(event) {
      if (event.origin !== expectedOrigin || !event.data || typeof event.data !== 'object') return;
      if (event.data.type === 'nextpay:success') {
        if (typeof options.onSuccess === 'function') options.onSuccess(event.data);
      } else if (event.data.type === 'nextpay:dismiss') {
        close('dismiss');
      }
    }

    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close('dismiss');
    });
    global.addEventListener('message', onMessage);
    global.addEventListener('keydown', onKeyDown);

    return { close: function () { close('programmatic'); } };
  }

  global.NextPay = { open: open };
})(window);
