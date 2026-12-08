(function (global) {
  if (global.NextPay) return;
  var script = document.createElement('script');
  var current = document.currentScript || document.querySelector('script[src*="/nextpay.js"]');
  var origin = current && current.src ? new URL(current.src, global.location.href).origin : global.location.origin;
  script.src = origin + '/sdk/checkout.js';
  script.async = false;
  document.head.appendChild(script);
})(window);
