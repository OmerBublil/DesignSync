// Source code that runs *inside* the inspected web page (via Playwright or
// the injected editor script). Kept as plain JS strings so the exact same
// selector algorithm is used during capture and during visual editing.

export const SELECTOR_FN = String.raw`
function dsSelector(el) {
  var valid = function (s) { return /^[A-Za-z_][\w-]*$/.test(s); };
  var uniqueId = function (e) {
    return e.id && valid(e.id) && document.querySelectorAll('#' + e.id).length === 1;
  };
  if (uniqueId(el)) return '#' + el.id;
  var parts = [];
  var cur = el;
  while (cur && cur.nodeType === 1 && cur !== document.documentElement) {
    if (cur === document.body) { parts.unshift('body'); break; }
    if (uniqueId(cur)) { parts.unshift('#' + cur.id); break; }
    var part = cur.tagName.toLowerCase();
    var cls = Array.prototype.filter.call(cur.classList, function (c) {
      return valid(c) && c.indexOf('ds-') !== 0;
    }).slice(0, 2);
    if (cls.length) part += '.' + cls.join('.');
    var parent = cur.parentElement;
    if (parent) {
      var tag = cur.tagName;
      var same = Array.prototype.filter.call(parent.children, function (c) { return c.tagName === tag; });
      if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(cur) + 1) + ')';
    }
    parts.unshift(part);
    cur = parent;
  }
  return parts.join(' > ');
}
`;

/** Returns the DOM snapshot. Must be a self-contained function body. */
export const EXTRACT_FN = String.raw`
(function () {
  ${SELECTOR_FN}
  var px = function (v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; };
  var sx = window.scrollX, sy = window.scrollY;
  var out = [];
  var ids = new Map();
  var counter = 0;
  var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, META: 1, LINK: 1, HEAD: 1, BR: 1 };
  function visit(el, depth, parentId) {
    if (out.length > 4000) return;
    if (SKIP[el.tagName]) return;
    var cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return;
    var r = el.getBoundingClientRect();
    var id = 'n' + (counter++);
    el.setAttribute('data-ds-id', id);
    ids.set(el, id);
    var ownText = '';
    var range = document.createRange();
    var textRects = [];
    for (var i = 0; i < el.childNodes.length; i++) {
      var c = el.childNodes[i];
      if (c.nodeType === 3 && c.textContent.trim()) {
        ownText += c.textContent.replace(/\s+/g, ' ');
        range.selectNodeContents(c);
        var rr = range.getBoundingClientRect();
        if (rr.width > 0 && rr.height > 0) textRects.push(rr);
      }
    }
    // Inline children (<b>, <a>, <span>) are part of the visual text block.
    var hasOnlyInline = el.children.length > 0 && Array.prototype.every.call(el.children, function (ch) {
      var d = getComputedStyle(ch).display; return d === 'inline' || ch.tagName === 'BR';
    });
    if (ownText.trim() && hasOnlyInline) ownText = el.innerText || ownText;
    var textBox;
    if (textRects.length) {
      var l = Infinity, t = Infinity, rgt = -Infinity, b = -Infinity;
      textRects.forEach(function (q) { l = Math.min(l, q.left); t = Math.min(t, q.top); rgt = Math.max(rgt, q.right); b = Math.max(b, q.bottom); });
      textBox = { x: l + sx, y: t + sy, width: rgt - l, height: b - t };
    }
    var visible = r.width > 0 && r.height > 0;
    if (visible) {
      var fs = px(cs.fontSize);
      var lh = cs.lineHeight === 'normal' ? Math.round(fs * 1.2) : px(cs.lineHeight);
      out.push({
        id: id,
        selector: dsSelector(el),
        tag: el.tagName.toLowerCase(),
        classes: Array.prototype.slice.call(el.classList, 0, 8),
        box: { x: r.left + sx, y: r.top + sy, width: r.width, height: r.height },
        text: ownText.trim() ? ownText.trim().slice(0, 300) : undefined,
        textBox: textBox,
        style: {
          color: cs.color,
          backgroundColor: cs.backgroundColor,
          fontFamily: cs.fontFamily,
          fontSize: fs,
          fontWeight: parseInt(cs.fontWeight, 10) || 400,
          lineHeight: lh,
          letterSpacing: cs.letterSpacing === 'normal' ? 0 : px(cs.letterSpacing),
          textAlign: cs.textAlign,
          borderRadius: px(cs.borderTopLeftRadius),
          borderColor: cs.borderTopColor,
          borderWidth: px(cs.borderTopWidth),
          paddingTop: px(cs.paddingTop), paddingRight: px(cs.paddingRight),
          paddingBottom: px(cs.paddingBottom), paddingLeft: px(cs.paddingLeft),
          gap: cs.rowGap === 'normal' ? 0 : px(cs.rowGap),
          opacity: parseFloat(cs.opacity)
        },
        margin: { top: px(cs.marginTop), right: px(cs.marginRight), bottom: px(cs.marginBottom), left: px(cs.marginLeft) },
        depth: depth,
        parentId: parentId,
        isImage: el.tagName === 'IMG' || el.tagName === 'SVG' || el.tagName === 'svg' || el.tagName === 'PICTURE' || el.tagName === 'VIDEO' || el.tagName === 'CANVAS' || (cs.backgroundImage && cs.backgroundImage !== 'none' && cs.backgroundImage.indexOf('url(') >= 0)
      });
    }
    if (el.tagName.toLowerCase() === 'svg') return;
    for (var j = 0; j < el.children.length; j++) visit(el.children[j], depth + 1, id);
  }
  visit(document.body, 0, undefined);
  return {
    nodes: out,
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight
  };
})()
`;
