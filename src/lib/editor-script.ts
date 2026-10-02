// The visual editor that is injected into the proxied website.
// It draws selection/hover overlays inside a Shadow DOM (so the site's CSS
// can't affect it), lets the user move elements by dragging, resize them
// with handles, nudge with arrow keys and measure distances (hold Alt).
// It talks to the DesignSync workbench through window.postMessage.
import { SELECTOR_FN } from "./inpage";

export const EDITOR_JS = String.raw`
(function () {
  if (window.__designsync) return;
  window.__designsync = true;
  ${SELECTOR_FN}

  var parentWin = window.parent;
  var send = function (msg) { msg.source = 'designsync'; parentWin.postMessage(msg, '*'); };

  // ---------- Overlay (shadow DOM) ----------
  var host = document.createElement('div');
  host.setAttribute('data-ds-overlay', '');
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
  var shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML =
    '<style>' +
    '.box{position:fixed;box-sizing:border-box;pointer-events:none}' +
    '.hover{outline:1.5px dashed #8b5cf6;background:rgba(139,92,246,.06)}' +
    '.sel{outline:2px solid #7c3aed}' +
    '.flash{outline:3px solid #f43f5e;background:rgba(244,63,94,.12);transition:opacity .6s}' +
    '.tag{position:fixed;font:600 11px/1 ui-sans-serif,system-ui;color:#fff;background:#7c3aed;padding:4px 6px;border-radius:4px;white-space:nowrap;pointer-events:none}' +
    '.h{position:fixed;width:9px;height:9px;background:#fff;border:1.5px solid #7c3aed;border-radius:2px;pointer-events:auto;box-sizing:border-box}' +
    '.m{position:fixed;background:#f43f5e;pointer-events:none}' +
    '.ml{position:fixed;font:600 10px/1 ui-sans-serif,system-ui;color:#fff;background:#f43f5e;padding:3px 4px;border-radius:3px;pointer-events:none}' +
    '.pad{position:fixed;background:rgba(16,185,129,.18);pointer-events:none}' +
    '</style><div id="root"></div>';
  var root = shadow.getElementById('root');
  var mk = function (cls) { var d = document.createElement('div'); d.className = cls; root.appendChild(d); return d; };
  var hoverBox = mk('box hover'), selBox = mk('box sel'), tag = mk('tag'), hoverTag = mk('tag');
  hoverTag.style.background = '#8b5cf6';
  var pads = [mk('pad'), mk('pad'), mk('pad'), mk('pad')];
  var handles = {};
  ['nw','n','ne','e','se','s','sw','w'].forEach(function (k) {
    var h = mk('h'); h.dataset.k = k;
    h.style.cursor = { nw:'nwse-resize', se:'nwse-resize', ne:'nesw-resize', sw:'nesw-resize', n:'ns-resize', s:'ns-resize', e:'ew-resize', w:'ew-resize' }[k] + '';
    handles[k] = h;
  });
  var measureEls = [];
  document.documentElement.appendChild(host);

  var place = function (el, r) {
    el.style.left = r.left + 'px'; el.style.top = r.top + 'px';
    el.style.width = r.width + 'px'; el.style.height = r.height + 'px';
  };
  var show = function (el, on) { el.style.display = on ? '' : 'none'; };

  // ---------- State ----------
  var enabled = true;
  var selected = null, hovered = null, altDown = false;
  var overrideStyle = document.createElement('style');
  overrideStyle.id = 'designsync-overrides';
  document.head.appendChild(overrideStyle);

  var isOverlay = function (el) { return el === host || (el && el.closest && el.closest('[data-ds-overlay]')); };
  var pick = function (x, y) {
    var el = document.elementFromPoint(x, y);
    if (!el || isOverlay(el) || el === document.documentElement) return null;
    return el;
  };
  var name = function (el) {
    var n = el.tagName.toLowerCase();
    if (el.id) n += '#' + el.id;
    else if (el.classList.length) n += '.' + Array.prototype.slice.call(el.classList, 0, 2).join('.');
    return n;
  };

  var PROPS = ['font-family','font-size','font-weight','line-height','letter-spacing','text-align','color','background-color',
    'width','height','padding-top','padding-right','padding-bottom','padding-left','margin-top','margin-right','margin-bottom','margin-left',
    'border-radius','gap','display','translate','opacity'];
  var info = function (el) {
    var cs = getComputedStyle(el), r = el.getBoundingClientRect(), styles = {};
    PROPS.forEach(function (p) { styles[p] = cs.getPropertyValue(p); });
    // Resolve keywords to pixels so they can be compared with design values.
    if (styles['line-height'] === 'normal') styles['line-height'] = Math.round(parseFloat(cs.fontSize) * 1.2) + 'px';
    if (styles['letter-spacing'] === 'normal') styles['letter-spacing'] = '0px';
    if (styles['gap'] === 'normal') styles['gap'] = '0px';
    if (styles['translate'] === 'none') styles['translate'] = '0px 0px';
    return {
      selector: dsSelector(el), name: name(el), tag: el.tagName.toLowerCase(),
      text: (el.innerText || '').trim().slice(0, 120),
      rect: { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height },
      styles: styles
    };
  };

  // ---------- Render loop ----------
  function render() {
    show(hoverBox, enabled && hovered && hovered !== selected);
    show(hoverTag, enabled && hovered && hovered !== selected && !altDown);
    if (hovered && enabled && hovered !== selected) {
      var hr = hovered.getBoundingClientRect();
      place(hoverBox, hr);
      hoverTag.textContent = name(hovered) + '  ' + Math.round(hr.width) + '×' + Math.round(hr.height);
      hoverTag.style.left = hr.left + 'px'; hoverTag.style.top = Math.max(0, hr.top - 20) + 'px';
    }
    var hasSel = enabled && selected && document.contains(selected);
    show(selBox, hasSel); show(tag, hasSel);
    Object.keys(handles).forEach(function (k) { show(handles[k], hasSel); });
    pads.forEach(function (p) { show(p, hasSel); });
    if (hasSel) {
      var r = selected.getBoundingClientRect();
      place(selBox, r);
      tag.textContent = name(selected) + '  ' + Math.round(r.width) + '×' + Math.round(r.height);
      tag.style.left = r.left + 'px';
      tag.style.top = (r.top > 22 ? r.top - 22 : r.bottom + 4) + 'px';
      var pos = { nw:[0,0], n:[.5,0], ne:[1,0], e:[1,.5], se:[1,1], s:[.5,1], sw:[0,1], w:[0,.5] };
      Object.keys(handles).forEach(function (k) {
        handles[k].style.left = (r.left + r.width * pos[k][0] - 4.5) + 'px';
        handles[k].style.top = (r.top + r.height * pos[k][1] - 4.5) + 'px';
      });
      // padding visualisation
      var cs = getComputedStyle(selected);
      var pt = parseFloat(cs.paddingTop), pr = parseFloat(cs.paddingRight), pb = parseFloat(cs.paddingBottom), pl = parseFloat(cs.paddingLeft);
      place(pads[0], { left: r.left, top: r.top, width: r.width, height: pt });
      place(pads[1], { left: r.right - pr, top: r.top + pt, width: pr, height: r.height - pt - pb });
      place(pads[2], { left: r.left, top: r.bottom - pb, width: r.width, height: pb });
      place(pads[3], { left: r.left, top: r.top + pt, width: pl, height: r.height - pt - pb });
    }
    renderMeasure();
    requestAnimationFrame(render);
  }

  // Alt + hover: distances between the selection and the hovered element.
  function renderMeasure() {
    measureEls.forEach(function (e) { e.remove(); });
    measureEls = [];
    if (!enabled || !altDown || !selected || !hovered || hovered === selected) return;
    var a = selected.getBoundingClientRect(), b = hovered.getBoundingClientRect();
    var line = function (x, y, w, h, label, lx, ly) {
      var l = mk('m'); place(l, { left: x, top: y, width: Math.max(w, 1), height: Math.max(h, 1) });
      var t = mk('ml'); t.textContent = Math.round(label); t.style.left = lx + 'px'; t.style.top = ly + 'px';
      measureEls.push(l, t);
    };
    var inside = a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom;
    if (inside) {
      var cy = a.top + a.height / 2, cx = a.left + a.width / 2;
      line(b.left, cy, a.left - b.left, 1, a.left - b.left, (b.left + a.left) / 2 - 8, cy + 4);
      line(a.right, cy, b.right - a.right, 1, b.right - a.right, (a.right + b.right) / 2 - 8, cy + 4);
      line(cx, b.top, 1, a.top - b.top, a.top - b.top, cx + 4, (b.top + a.top) / 2 - 6);
      line(cx, a.bottom, 1, b.bottom - a.bottom, b.bottom - a.bottom, cx + 4, (a.bottom + b.bottom) / 2 - 6);
      return;
    }
    var midY = (Math.max(a.top, b.top) + Math.min(a.bottom, b.bottom)) / 2;
    var midX = (Math.max(a.left, b.left) + Math.min(a.right, b.right)) / 2;
    if (b.left >= a.right) line(a.right, midY, b.left - a.right, 1, b.left - a.right, (a.right + b.left) / 2 - 8, midY + 4);
    if (a.left >= b.right) line(b.right, midY, a.left - b.right, 1, a.left - b.right, (b.right + a.left) / 2 - 8, midY + 4);
    if (b.top >= a.bottom) line(midX, a.bottom, 1, b.top - a.bottom, b.top - a.bottom, midX + 4, (a.bottom + b.top) / 2 - 6);
    if (a.top >= b.bottom) line(midX, b.bottom, 1, a.top - b.bottom, a.top - b.bottom, midX + 4, (b.bottom + a.top) / 2 - 6);
  }
  requestAnimationFrame(render);

  // ---------- Selection ----------
  function select(el, scroll) {
    selected = el;
    if (!el) { send({ type: 'ds:select', info: null }); return; }
    if (scroll) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    send({ type: 'ds:select', info: info(el) });
  }

  var parseTranslate = function (el) {
    var t = getComputedStyle(el).translate;
    if (!t || t === 'none') return [0, 0];
    var p = t.split(/\s+/).map(parseFloat);
    return [p[0] || 0, p[1] || 0];
  };
  var round = function (n) { return Math.round(n * 10) / 10; };

  // ---------- Pointer interactions ----------
  var drag = null;
  document.addEventListener('mousemove', function (e) {
    if (!enabled) return;
    altDown = e.altKey;
    if (drag) { onDrag(e); return; }
    hovered = pick(e.clientX, e.clientY);
  }, true);

  shadow.addEventListener('mousedown', function (e) {
    var k = e.target && e.target.dataset && e.target.dataset.k;
    if (!k || !selected) return;
    e.preventDefault(); e.stopPropagation();
    var r = selected.getBoundingClientRect();
    drag = { kind: 'resize', k: k, x: e.clientX, y: e.clientY, w: r.width, h: r.height, t: parseTranslate(selected), el: selected };
  }, true);

  document.addEventListener('mousedown', function (e) {
    if (!enabled || isOverlay(e.target) || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    var el = pick(e.clientX, e.clientY);
    if (selected && el && (el === selected || selected.contains(el))) {
      drag = { kind: 'maybe-move', x: e.clientX, y: e.clientY, t: parseTranslate(selected), el: selected, target: el };
    } else {
      drag = { kind: 'click', target: el };
    }
  }, true);

  function onDrag(e) {
    var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (drag.kind === 'maybe-move' && Math.hypot(dx, dy) > 3) drag.kind = 'move';
    if (drag.kind === 'move') {
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      drag.props = { translate: round(drag.t[0] + dx) + 'px ' + round(drag.t[1] + dy) + 'px' };
    } else if (drag.kind === 'resize') {
      var k = drag.k, w = drag.w, h = drag.h, tx = drag.t[0], ty = drag.t[1];
      if (k.indexOf('e') >= 0) w = drag.w + dx;
      if (k.indexOf('w') >= 0) { w = drag.w - dx; tx = drag.t[0] + dx; }
      if (k.indexOf('s') >= 0) h = drag.h + dy;
      if (k.indexOf('n') >= 0) { h = drag.h - dy; ty = drag.t[1] + dy; }
      if (e.shiftKey && k.length === 2) { var ratio = drag.w / drag.h; h = w / ratio; }
      drag.props = {};
      if (k !== 'n' && k !== 's') drag.props.width = round(Math.max(1, w)) + 'px';
      if (k !== 'e' && k !== 'w') drag.props.height = round(Math.max(1, h)) + 'px';
      if (tx !== drag.t[0] || ty !== drag.t[1]) drag.props.translate = round(tx) + 'px ' + round(ty) + 'px';
    } else return;
    for (var p in drag.props) drag.el.style.setProperty(p, drag.props[p], 'important');
    send({ type: 'ds:dragging', props: drag.props });
  }

  document.addEventListener('mouseup', function (e) {
    if (!enabled || !drag) return;
    e.preventDefault(); e.stopPropagation();
    var d = drag; drag = null;
    if ((d.kind === 'move' || d.kind === 'resize') && d.props) {
      send({ type: 'ds:change', selector: dsSelector(d.el), props: d.props, source: 'visual' });
    } else if (d.kind === 'click' || d.kind === 'maybe-move') {
      select(d.target, false);
    }
  }, true);

  // Block the site's own click handlers / navigation while editing.
  ['click', 'dblclick', 'submit', 'auxclick'].forEach(function (t) {
    document.addEventListener(t, function (e) {
      if (enabled && !isOverlay(e.target)) { e.preventDefault(); e.stopPropagation(); }
    }, true);
  });
  // Pointer events: stop the site's handlers, but don't preventDefault (that would cancel mouse events).
  ['pointerdown', 'pointerup', 'touchstart'].forEach(function (t) {
    document.addEventListener(t, function (e) {
      if (enabled && !isOverlay(e.target)) e.stopPropagation();
    }, true);
  });

  document.addEventListener('keydown', function (e) {
    altDown = e.altKey;
    if (!enabled || !selected) return;
    if (e.key === 'Escape') { select(null); return; }
    if (e.key === 'Enter' && selected.parentElement && selected.parentElement !== document.body) {
      e.preventDefault(); select(e.shiftKey ? selected.firstElementChild || selected : selected.parentElement, false); return;
    }
    var step = e.shiftKey ? 10 : 1, t = parseTranslate(selected), m = null;
    if (e.key === 'ArrowLeft') m = [t[0] - step, t[1]];
    if (e.key === 'ArrowRight') m = [t[0] + step, t[1]];
    if (e.key === 'ArrowUp') m = [t[0], t[1] - step];
    if (e.key === 'ArrowDown') m = [t[0], t[1] + step];
    if (m) {
      e.preventDefault();
      var v = round(m[0]) + 'px ' + round(m[1]) + 'px';
      selected.style.setProperty('translate', v, 'important');
      send({ type: 'ds:change', selector: dsSelector(selected), props: { translate: v }, source: 'visual' });
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault(); send({ type: e.shiftKey ? 'ds:redo' : 'ds:undo' });
    }
  }, true);
  document.addEventListener('keyup', function (e) { altDown = e.altKey; }, true);

  // ---------- Messages from the workbench ----------
  window.addEventListener('message', function (e) {
    var m = e.data;
    if (!m || m.target !== 'designsync') return;
    if (m.type === 'setCss') {
      overrideStyle.textContent = m.css || '';
      // Inline styles set while dragging are now represented in the stylesheet.
      document.querySelectorAll('[style]').forEach(function (el) {
        ['translate', 'width', 'height'].forEach(function (p) {
          if (el.style.getPropertyPriority(p) === 'important') el.style.removeProperty(p);
        });
      });
      if (selected) send({ type: 'ds:select', info: info(selected) });
    } else if (m.type === 'select') {
      var el = null;
      try { el = m.selector ? document.querySelector(m.selector) : null; } catch (err) {}
      select(el, true);
    } else if (m.type === 'flash') {
      var target = null;
      try { target = document.querySelector(m.selector); } catch (err) {}
      if (!target) { send({ type: 'ds:notfound', selector: m.selector }); return; }
      target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      var f = mk('box flash');
      var tick = function () { place(f, target.getBoundingClientRect()); };
      var iv = setInterval(tick, 16); tick();
      setTimeout(function () { f.style.opacity = '0'; }, 1200);
      setTimeout(function () { clearInterval(iv); f.remove(); }, 1900);
    } else if (m.type === 'mode') {
      enabled = m.mode === 'edit';
      if (!enabled) { hovered = null; }
    }
  });

  var sendScroll = function () {
    send({ type: 'ds:scroll', x: scrollX, y: scrollY, height: document.documentElement.scrollHeight });
  };
  window.addEventListener('scroll', sendScroll, { passive: true });
  window.addEventListener('load', sendScroll);
  send({ type: 'ds:ready', title: document.title, height: document.documentElement.scrollHeight });
})();
`;
