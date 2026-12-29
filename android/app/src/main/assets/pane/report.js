// Reports to PaneView (PageReport.kt): the areas of the page that scroll or handle their own drags (touch-action: none),
// with the finger directions that they still take, the theme colour, and the status line of the page (README R74). An
// element with data-florb-swipe ("up down left right") takes those swipes. It scans on load and on DOM changes, and
// measures again after every scroll and resize, at most once per frame.
(function () {
  if (window.__florbPage || !window.FlorbPage) return;
  window.__florbPage = true;
  var candidates = [];
  var lastGlance = null;
  var frame = 0;
  var scanTimer = 0;
  function tell(message) { window.FlorbPage.postMessage(JSON.stringify(message)); }
  function scrolls(value) { return value === 'auto' || value === 'scroll'; }
  function scan() {
    var all = document.getElementsByTagName('*');
    candidates = [];
    for (var i = 0; i < all.length; i++) {
      var style = getComputedStyle(all[i]);
      if (scrolls(style.overflowX) || scrolls(style.overflowY) || style.touchAction === 'none' || all[i].hasAttribute('data-florb-swipe')) candidates.push(all[i]);
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    tell({ type: 'theme', color: meta ? meta.getAttribute('content') || '' : '' });
    var glance = document.querySelector('meta[name="florb-glance"]');
    var line = glance ? glance.getAttribute('content') || '' : '';
    if (line !== lastGlance) { lastGlance = line; tell({ type: 'glance', text: line }); }
    report();
  }
  function report() {
    frame = 0;
    var areas = [];
    for (var i = 0; i < candidates.length && areas.length < 64; i++) {
      var el = candidates[i];
      if (!el.isConnected || el === document.documentElement || el === document.body) continue;
      var r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.bottom < 0 || r.top > innerHeight) continue;
      var style = getComputedStyle(el);
      var left = false, right = false, up = false, down = false;
      var swipes = (el.getAttribute('data-florb-swipe') || '').split(' ');
      if (el.hasAttribute('data-florb-swipe')) {
        left = swipes.indexOf('left') !== -1; right = swipes.indexOf('right') !== -1;
        up = swipes.indexOf('up') !== -1; down = swipes.indexOf('down') !== -1;
      } else if (style.touchAction === 'none') {
        left = right = up = down = true;
      } else {
        // An end counts as reached within 8 pixels, because scroll snapping can leave a few pixels there.
        var maxX = el.scrollWidth - el.clientWidth;
        if (scrolls(style.overflowX) && maxX > 8) {
          var rtl = style.direction === 'rtl';
          var low = rtl ? -maxX : 0, high = rtl ? 0 : maxX;
          // A finger moving left shows more content on the right.
          left = el.scrollLeft < high - 8;
          right = el.scrollLeft > low + 8;
        }
        var maxY = el.scrollHeight - el.clientHeight;
        if (scrolls(style.overflowY) && maxY > 8) {
          up = el.scrollTop < maxY - 8;
          down = el.scrollTop > 8;
        }
      }
      if (left || right || up || down) {
        areas.push([r.left, r.top, r.right, r.bottom, left ? 1 : 0, right ? 1 : 0, up ? 1 : 0, down ? 1 : 0]);
      }
    }
    tell({ type: 'scroll', width: innerWidth, areas: areas });
  }
  function soon() { if (!frame) frame = requestAnimationFrame(report); }
  function rescan() { clearTimeout(scanTimer); scanTimer = setTimeout(scan, 150); }
  addEventListener('scroll', soon, { capture: true, passive: true });
  addEventListener('resize', rescan);
  new MutationObserver(rescan).observe(document.documentElement, {
    subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'open', 'hidden', 'content', 'data-florb-swipe']
  });
  scan();
})();
