/* Jawab embed. <script src=".../embed.js" data-form="KEY" async></script> */
(function (w, d) {
  var N = 'Jawab',
    T = 'jawab:resize',
    P = ['utm_source', 'utm_medium', 'utm_campaign'],
    frames = [];
  if (w[N] && w[N].v) return w[N].scan();
  function init(s) {
    var key = s.getAttribute('data-form');
    if (!key || s.getAttribute('data-jawab')) return;
    s.setAttribute('data-jawab', '1');
    var o = new URL(s.src, d.baseURI).origin,
      q = new URLSearchParams(),
      here = new URLSearchParams(location.search),
      i = d.createElement('iframe'),
      url = o + '/f/' + encodeURIComponent(key);
    q.set('page', location.origin + location.pathname);
    P.forEach(function (k) {
      if (here.get(k)) q.set(k, here.get(k));
    });
    try {
      if (d.referrer) q.set('ref', new URL(d.referrer).hostname);
    } catch {
      /* no usable referrer */
    }
    i.src = url + '?' + q;
    i.title = 'Contact form';
    i.referrerPolicy = 'strict-origin-when-cross-origin';
    i.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
    i.style.cssText = 'width:100%;border:0;display:block;height:560px';
    s.parentNode.insertBefore(i, s.nextSibling);
    var f = { i: i, o: o, ok: 0 };
    frames.push(f);
    setTimeout(function () {
      if (f.ok) return;
      var a = d.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = 'Open the contact form';
      i.parentNode.insertBefore(a, i.nextSibling);
    }, 8000);
  }
  function scan() {
    var l = d.querySelectorAll('script[data-form]');
    for (var n = 0; n < l.length; n++) init(l[n]);
  }
  w.addEventListener('message', function (e) {
    var m = e.data;
    if (!m || m.type !== T || typeof m.height !== 'number') return;
    frames.forEach(function (f) {
      if (e.origin === f.o && e.source === f.i.contentWindow) {
        f.ok = 1;
        f.i.style.height = Math.min(5000, Math.max(100, Math.ceil(m.height))) + 'px';
      }
    });
  });
  w[N] = { v: 1, scan: scan };
  scan();
})(window, document);
