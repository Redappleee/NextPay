(function (global) {
  function detectBaseOrigin() {
    var script =
      document.currentScript ||
      document.querySelector('script[src*="/sdk/checkout.js"]') ||
      document.querySelector('script[src*="/nextpay.js"]');
    if (script && script.src) {
      try {
        return new URL(script.src, global.location.href).origin;
      } catch {}
    }
    return global.location.origin;
  }

  function randomNonce() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    return String(Date.now()) + '-' + Math.random().toString(16).slice(2);
  }

  function buildCheckoutUrl(options, baseOrigin, nonce, embedded) {
    var target;
    if (options.embedUrl) {
      target = new URL(options.embedUrl, baseOrigin);
    } else if (options.checkoutUrl || options.checkout_url) {
      target = new URL(options.checkoutUrl || options.checkout_url, baseOrigin);
    } else if (options.order_id || options.id) {
      var orderId = options.order_id || options.id;
      target = new URL('/checkout/' + encodeURIComponent(orderId), baseOrigin);
    } else {
      throw new Error('NextPay requires order_id or checkoutUrl.');
    }

    if (embedded) target.searchParams.set('embed', '1');
    else target.searchParams.delete('embed');

    if (options.session_token) target.searchParams.set('session_token', options.session_token);
    if (options.key) target.searchParams.set('key', options.key);
    if (options.description) target.searchParams.set('description', String(options.description).slice(0, 120));
    if (options.name) target.searchParams.set('name', String(options.name).slice(0, 80));
    if (options.prefill && typeof options.prefill === 'object') {
      if (options.prefill.name) target.searchParams.set('prefill_name', String(options.prefill.name).slice(0, 80));
      if (options.prefill.email) target.searchParams.set('prefill_email', String(options.prefill.email).slice(0, 120));
      if (options.prefill.contact) target.searchParams.set('prefill_contact', String(options.prefill.contact).slice(0, 30));
      if (options.prefill.vpa || options.prefill.upi) {
        target.searchParams.set('prefill_upi', String(options.prefill.vpa || options.prefill.upi).slice(0, 80));
      }
    }
    target.searchParams.set('origin', global.location.origin);
    if (nonce) target.searchParams.set('nonce', nonce);
    return target;
  }

  function NextPay(options) {
    if (!(this instanceof NextPay)) return new NextPay(options);
    if (!options || typeof options !== 'object') {
      throw new Error('NextPay requires an options object.');
    }
    this.options = options;
    this.baseOrigin = options.origin ? new URL(options.origin).origin : detectBaseOrigin();
    this.listeners = {};
    this._overlay = null;
    this._frame = null;
    this._fallbackTimer = null;
    this._autoCloseTimer = null;
    this._cleanup = null;
    this._nonce = '';
    this._ready = false;
    this._completed = false;
  }

  NextPay.prototype.on = function (eventName, callback) {
    if (typeof callback !== 'function') return this;
    if (!this.listeners[eventName]) this.listeners[eventName] = [];
    this.listeners[eventName].push(callback);
    return this;
  };

  NextPay.prototype._emit = function (eventName, payload) {
    var list = this.listeners[eventName] || [];
    for (var i = 0; i < list.length; i++) {
      try {
        list[i](payload);
      } catch {}
    }
  };

  NextPay.prototype.redirect = function () {
    var url = buildCheckoutUrl(this.options, this.baseOrigin, '', false);
    global.location.assign(url.toString());
  };

  NextPay.prototype.close = function () {
    if (typeof this._cleanup === 'function') this._cleanup(this._completed ? 'complete' : 'programmatic');
  };

  NextPay.prototype.open = function () {
    var self = this;
    if (self._overlay) return self;

    var orderId = self.options.order_id || self.options.id || '';
    var nonce = randomNonce();
    self._nonce = nonce;
    self._ready = false;
    self._completed = false;

    var iframeUrl = buildCheckoutUrl(self.options, self.baseOrigin, nonce, true);
    var hostedUrl = buildCheckoutUrl(self.options, self.baseOrigin, '', false);
    var expectedOrigin = iframeUrl.origin;
    var isMobile = global.innerWidth <= 780;

    var overlay = document.createElement('div');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'NextPay Checkout');
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;background:rgba(15,23,42,0.6);display:flex;' +
      (isMobile ? 'align-items:flex-end;justify-content:center;padding:0;' : 'align-items:center;justify-content:center;padding:16px;') +
      'backdrop-filter:blur(3px);';

    var container = document.createElement('div');
    container.style.cssText = isMobile
      ? 'position:relative;width:100%;height:94vh;max-height:94vh;border-radius:18px 18px 0 0;overflow:hidden;background:#fff;box-shadow:0 -12px 40px rgba(15,35,66,0.3);'
      : 'position:relative;width:min(940px,100%);height:min(640px,92vh);border-radius:18px;overflow:hidden;background:#fff;box-shadow:0 24px 60px rgba(15,35,66,0.35);';

    var frame = document.createElement('iframe');
    frame.src = iframeUrl.toString();
    frame.title = 'NextPay Checkout';
    frame.allow = 'payment';
    frame.style.cssText = 'width:100%;height:100%;border:0;display:block;background:#fff;';

    var fallbackBar = document.createElement('div');
    fallbackBar.style.cssText =
      'display:none;position:absolute;inset:0;background:#fff;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center;font-family:system-ui,-apple-system,sans-serif;color:#111827;';
    fallbackBar.innerHTML =
      '<p style="margin:0;font-size:16px;font-weight:700;">Embedded checkout is taking longer than expected</p>' +
      '<p style="margin:0;font-size:13px;color:#4b5563;max-width:380px;">Continue on the hosted NextPay checkout page to select your payment option securely.</p>';

    var fallbackBtn = document.createElement('a');
    fallbackBtn.href = hostedUrl.toString();
    fallbackBtn.textContent = 'Continue to NextPay Checkout';
    fallbackBtn.style.cssText =
      'display:inline-block;padding:11px 18px;border-radius:8px;background:#111827;color:#fff;text-decoration:none;font-size:14px;font-weight:700;';
    var fallbackClose = document.createElement('button');
    fallbackClose.type = 'button';
    fallbackClose.textContent = 'Cancel';
    fallbackClose.style.cssText =
      'padding:8px 14px;border:1px solid #d1d5db;border-radius:8px;background:#fff;color:#374151;font-size:13px;font-weight:600;cursor:pointer;';
    fallbackBar.appendChild(fallbackBtn);
    fallbackBar.appendChild(fallbackClose);

    container.appendChild(frame);
    container.appendChild(fallbackBar);
    overlay.appendChild(container);
    document.body.appendChild(overlay);

    var previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    self._overlay = overlay;
    self._frame = frame;

    function cleanup(reason) {
      if (!overlay.parentNode) return;
      if (self._fallbackTimer) {
        clearTimeout(self._fallbackTimer);
        self._fallbackTimer = null;
      }
      if (self._autoCloseTimer) {
        clearTimeout(self._autoCloseTimer);
        self._autoCloseTimer = null;
      }
      global.removeEventListener('message', onMessage);
      global.removeEventListener('keydown', onKeyDown);
      overlay.parentNode.removeChild(overlay);
      document.body.style.overflow = previousOverflow;
      self._overlay = null;
      self._frame = null;
      self._cleanup = null;
      if (reason === 'dismiss' && !self._completed) {
        if (self.options.modal && typeof self.options.modal.ondismiss === 'function') {
          self.options.modal.ondismiss();
        }
        if (typeof self.options.onCancel === 'function') {
          self.options.onCancel();
        }
        self._emit('modal.dismiss', { order_id: orderId });
      } else if (reason === 'complete') {
        self._emit('modal.close', { order_id: orderId, completed: true });
      }
    }

    self._cleanup = cleanup;

    function onKeyDown(e) {
      if (e.key === 'Escape') cleanup(self._completed ? 'complete' : 'dismiss');
    }

    function onMessage(event) {
      if (event.origin !== expectedOrigin) return;
      if (event.source !== frame.contentWindow) return;
      if (!event.data || typeof event.data !== 'object') return;
      if (orderId && event.data.order_id && event.data.order_id !== orderId) return;
      if (event.data.nonce && event.data.nonce !== nonce) return;

      if (event.data.type === 'nextpay:ready') {
        self._ready = true;
        if (self._fallbackTimer) {
          clearTimeout(self._fallbackTimer);
          self._fallbackTimer = null;
        }
        fallbackBar.style.display = 'none';
        self._emit('ready', event.data);
      } else if (event.data.type === 'nextpay:success') {
        self._completed = true;
        var responsePayload = {
          nextpay_order_id: event.data.nextpay_order_id || event.data.order_id || orderId,
          nextpay_payment_id: event.data.nextpay_payment_id || event.data.paymentId,
          nextpay_signature: event.data.nextpay_signature || '',
          method: event.data.method || '',
          amount: event.data.amount,
          currency: event.data.currency || 'INR',
          status: 'captured',
        };
        if (typeof self.options.handler === 'function') {
          self.options.handler(responsePayload);
        }
        self._emit('payment.success', responsePayload);
        if (self.options.autoClose !== false) {
          var delay = Number(self.options.autoCloseMs);
          self._autoCloseTimer = setTimeout(function () {
            cleanup('complete');
          }, Number.isFinite(delay) && delay >= 0 ? delay : 1800);
        }
      } else if (event.data.type === 'nextpay:failed') {
        if (typeof self.options.onFailure === 'function') {
          self.options.onFailure(event.data);
        }
        self._emit('payment.failed', event.data);
      } else if (event.data.type === 'nextpay:pending') {
        if (typeof self.options.onPending === 'function') {
          self.options.onPending(event.data);
        }
        self._emit('payment.pending', event.data);
      } else if (event.data.type === 'nextpay:dismiss') {
        cleanup(self._completed ? 'complete' : 'dismiss');
      }
    }

    fallbackClose.addEventListener('click', function () {
      cleanup('dismiss');
    });
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) cleanup(self._completed ? 'complete' : 'dismiss');
    });
    global.addEventListener('message', onMessage);
    global.addEventListener('keydown', onKeyDown);

    self._fallbackTimer = setTimeout(function () {
      if (!self._ready) {
        if (self.options.redirectFallback === 'auto') {
          cleanup('programmatic');
          self.redirect();
        } else {
          fallbackBar.style.display = 'flex';
        }
      }
    }, Number(self.options.fallbackTimeoutMs) || 6000);

    return self;
  };

  NextPay.open = function (options) {
    var instance = new NextPay(options);
    return instance.open();
  };

  global.NextPay = NextPay;
})(window);
