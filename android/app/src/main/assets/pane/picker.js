// Picker mode of a website pane (PaneView.startPicker): a tap selects the element under the finger and outlines it;
// scrolling still works. The selector prefers a unique id, else a short path of tag names, up to two classes and
// :nth-of-type, as short as stays unique.
(function () {
  if (window.__florbPicker) { window.__florbPicker.start(); return; }
  var box = null, shield = null, current = null, active = false;
  function esc(s) { return window.CSS && CSS.escape ? CSS.escape(s) : s; }
  function draw() {
    if (!box) {
      box = document.createElement('div');
      box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:3px solid #3a63d6;background:rgba(58,99,214,0.2);border-radius:4px;display:none';
      document.documentElement.appendChild(box);
    }
    if (!current || !active) { box.style.display = 'none'; return; }
    var r = current.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = r.left + 'px'; box.style.top = r.top + 'px';
    box.style.width = r.width + 'px'; box.style.height = r.height + 'px';
  }
  function stable(c) { var digits = 0; for (var i = 0; i < c.length; i++) if (c[i] >= '0' && c[i] <= '9') digits++; return digits < 3; }
  function selectorFor(el) {
    if (el.id && document.querySelectorAll('#' + esc(el.id)).length === 1) return '#' + esc(el.id);
    var parts = [], node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement && parts.length < 7) {
      if (node.id && document.querySelectorAll('#' + esc(node.id)).length === 1) { parts.unshift('#' + esc(node.id)); break; }
      var part = node.tagName.toLowerCase();
      var classes = Array.prototype.filter.call(node.classList, stable).slice(0, 2);
      if (classes.length) part += '.' + classes.map(esc).join('.');
      var parent = node.parentElement;
      if (parent) {
        var same = Array.prototype.filter.call(parent.children, function (c) { return c.tagName === node.tagName; });
        if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      var selector = parts.join(' > ');
      if (document.querySelectorAll(selector).length === 1) return selector;
      node = parent;
    }
    return parts.join(' > ');
  }
  function report() {
    draw();
    if (!current) return;
    var r = current.getBoundingClientRect();
    var name = current.tagName.toLowerCase() + (current.id ? '#' + current.id : '');
    var text = (current.innerText || '').trim().split('\n')[0].slice(0, 40);
    window.FlorbPage.postMessage(JSON.stringify({ type: 'picked', selector: selectorFor(current), label: text ? name + ' “' + text + '”' : name, size: Math.round(r.width) + ' × ' + Math.round(r.height) }));
  }
  // A clear layer over the page takes the taps, so no link, button or form control reacts. The page still scrolls.
  function onTap(e) {
    e.preventDefault(); e.stopPropagation();
    var under = document.elementsFromPoint(e.clientX, e.clientY);
    for (var i = 0; i < under.length; i++) {
      var el = under[i];
      if (el === shield || el === box || el === document.documentElement || el === document.body) continue;
      current = el; report(); return;
    }
  }
  function showShield(on) {
    if (!shield) {
      shield = document.createElement('div');
      shield.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:transparent;touch-action:pan-x pan-y';
      shield.addEventListener('click', onTap, true);
    }
    if (on && !shield.isConnected) document.documentElement.appendChild(shield);
    if (!on && shield.isConnected) shield.remove();
  }
  window.__florbPicker = {
    start: function () { active = true; current = null; showShield(true); draw(); },
    stop: function () { active = false; current = null; showShield(false); draw(); },
    clear: function () { current = null; draw(); },
    parent: function () {
      if (current && current.parentElement && current.parentElement !== document.body && current.parentElement !== document.documentElement) {
        current = current.parentElement; report();
      }
    }
  };
  addEventListener('scroll', draw, true);
  window.__florbPicker.start();
})();
