// Inline formatting for item text (Dynalist style): `code`, **bold**,
// __italic__, ~~strikethrough~~, ==highlight==, [link text](url), bare links,
// and image links: ![caption](url) or !https://… (preview pops up on hover).
// A line that is just --- (three or more dashes) is a horizontal rule.
//
// The produced HTML always has exactly the raw text as its textContent: the
// markup characters are kept in <span class="md"> elements that CSS hides
// unless the item is being edited. That way caret offsets mean the same thing
// whether or not an item is formatted, and editing never has to swap DOM.

const URL_RE = String.raw`https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'"]`;
const RE = new RegExp(
  [
    String.raw`!\[([^\]\n]*)\]\(([^\s()]+)\)`, // 1,2  ![caption](url)
    `!(${URL_RE})`, //                           3    !https://…
    '(`[^`\\n]+`)', //                           4    `code`
    String.raw`(\*\*[^*\n]+\*\*)`, //            5    **bold**
    '(__[^_\\n]+__)', //                         6    __italic__
    '(~~[^~\\n]+~~)', //                         7    ~~strike~~
    '(==[^=\\n]+==)', //                         8    ==highlight==
    String.raw`\[([^\]\n]+)\]\(([^\s()]+)\)`, // 9,10 [text](url)
    `(${URL_RE})`, //                            11   https://…
  ].join('|'),
  'g',
);

// Settings → Linked images: preview on hover (default) or show inline. When
// inline, each image link is followed by the picture itself (an <img> has no
// text, so the line's textContent is unchanged).
let inlineImages = false;
export function setInlineImages(on) { inlineImages = !!on; }
export const isInlineImages = () => inlineImages;
const inlineImg = (href) =>
  inlineImages ? `<img class="inline-img" src="${esc(href)}" data-href="${esc(href)}" alt="" loading="lazy" draggable="false">` : '';

// Links without a scheme ("example.com") open as https.
export const linkHref = (url) => (/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : 'https://' + url);

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const esc = (s) => s.replace(/[&<>"]/g, (c) => ESC[c]);
const md = (s) => `<span class="md">${esc(s)}</span>`;
const link = (href, inner, cls = '') =>
  `<span class="link${cls}" data-href="${esc(href)}">${inner}</span>`;
// Styles nest (**__bold italic__**), so the inside is formatted again.
const wrap = (mark, tag, s) => md(mark) + `<${tag}>${format(s.slice(mark.length, -mark.length))}</${tag}>` + md(mark);

export function format(text) {
  if (!text) return '';
  // Nothing but dashes: a horizontal rule (CSS shows the dashes while editing
  // if show-md is on, and draws it only for outline lines, not titles or cells).
  if (/^-{3,}\s*$/.test(text)) return `<span class="hr">${esc(text)}</span>`;
  let out = '';
  let last = 0;
  for (const m of text.matchAll(RE)) {
    out += esc(text.slice(last, m.index));
    const [s, imgCap, imgUrl, imgBare, code, bold, ital, strike, high, label, target, url] = m;
    // Image links show as an "Image" chip; the URL is only visible while editing.
    if (imgUrl !== undefined) out += md('![') + link(linkHref(imgUrl), esc(imgCap), ' img') + md(`](${imgUrl})`) + inlineImg(linkHref(imgUrl));
    else if (imgBare) out += md('!') + link(imgBare, md(imgBare), ' img bare') + inlineImg(imgBare);
    else if (code) out += md('`') + `<code>${esc(code.slice(1, -1))}</code>` + md('`');
    else if (bold) out += wrap('**', 'b', bold);
    else if (ital) out += wrap('__', 'i', ital);
    else if (strike) out += wrap('~~', 's', strike);
    else if (high) out += wrap('==', 'mark', high);
    else if (label) out += md('[') + link(linkHref(target), formatPlain(label)) + md(`](${target})`);
    else if (url) out += link(url, esc(url));
    last = m.index + s.length;
  }
  return out + esc(text.slice(last));
}

// Where format() puts its hidden markup, as one entry per formatted span:
// { start, end, marks: [[from, to], …] } in character offsets of text.
// Editing uses it to keep a deletion from removing half of a pair.
export function markers(text, base = 0, out = []) {
  if (!text) return out;
  for (const m of text.matchAll(RE)) {
    const [s, imgCap, imgUrl, imgBare, code, bold, ital, strike, high, label] = m;
    const i = base + m.index, j = i + s.length;
    const add = (...marks) => out.push({ start: i, end: j, marks });
    if (imgUrl !== undefined) add([i, i + 2], [i + 2 + imgCap.length, j]);
    else if (imgBare) add([i, j]);
    else if (code) add([i, i + 1], [j - 1, j]);
    else if (bold || ital || strike || high) {
      add([i, i + 2], [j - 2, j]);
      markers(s.slice(2, -2), i + 2, out);
    } else if (label) {
      add([i, i + 1], [i + 1 + label.length, j]);
      if (!/https?:\/\/|\]\(/.test(label)) markers(label, i + 1, out);
    }
  }
  return out;
}

// Link text may be styled (**bold** etc.) but must not contain more links.
function formatPlain(text) {
  return /https?:\/\/|\]\(/.test(text) ? esc(text) : format(text);
}
