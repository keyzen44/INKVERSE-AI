/**
 * Server-side rich-text normalisation for the writer studio.
 *
 * Chapter prose is stored as either plain text/markdown or a small, fixed set
 * of HTML tags produced by the editor toolbar. Accepting arbitrary HTML would
 * turn chapter rendering into an XSS sink (the reader, export and preview all
 * inject it), so every HTML payload is rebuilt from an allowlist here — the
 * client-side sanitiser is a convenience, not the security boundary.
 *
 * Allowed: p, br, h2, h3, strong, b, em, i, u, blockquote, hr, ul, ol, li and
 * `span.dialogue` (the dialogue formatting produced by the toolbar). Everything
 * else is dropped, keeping its text content. `div` is normalised to `p`.
 */

const ALLOWED = new Set(['p', 'br', 'h2', 'h3', 'strong', 'b', 'em', 'i', 'u', 'blockquote', 'hr', 'ul', 'ol', 'li', 'span']);
const VOID = new Set(['br', 'hr']);
const BLOCK = new Set(['p', 'h2', 'h3', 'blockquote', 'ul', 'ol', 'li', 'hr']);
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template', 'noscript']);

const escapeHtml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = value => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** True when a string looks like it contains HTML markup rather than prose. */
// Detect every standard HTML element, plus any tag carrying a potentially
// dangerous attribute. Unknown bare words such as <OPEN> remain prose; a
// payload such as <img onerror=...> or <custom-element onclick=...> cannot
// bypass server-side normalisation merely because its tag is not allowlisted.
const HTML_LIKE = /<\s*\/?\s*(?:a|abbr|article|aside|audio|b|base|blockquote|body|br|button|canvas|code|div|em|embed|fieldset|figcaption|figure|footer|form|h[1-6]|head|header|hr|html|i|iframe|img|input|label|li|link|main|math|meta|nav|noscript|object|ol|option|p|picture|pre|script|section|select|source|span|strong|style|svg|table|tbody|td|template|textarea|tfoot|th|thead|tr|u|ul|video)\b|<\s*[a-zA-Z][^>]*\s(?:on[a-z]+|style|href|src|class|id)\s*=|<!--/i;
export const looksLikeHtml = value => typeof value === 'string' && HTML_LIKE.test(value);

const MAX_INPUT = 400_000;
const MAX_OUTPUT = 300_000;

function readTag(raw) {
  const match = /^<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>$/.exec(raw);
  if (!match) return null;
  const [, closing, name, rest] = match;
  const attributes = {};
  for (const attribute of rest.matchAll(/([a-zA-Z-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    attributes[attribute[1].toLowerCase()] = attribute[3] ?? attribute[4] ?? attribute[5] ?? '';
  }
  return { closing: Boolean(closing), selfClosing: /\/\s*$/.test(rest), name: name.toLowerCase(), attributes };
}

/**
 * Rebuild an HTML fragment from the allowlist. Unknown tags are dropped but
 * their children survive; dangerous elements are dropped with their content.
 */
export function sanitizeRichHtml(input) {
  if (typeof input !== 'string' || !input) return '';
  const source = input.slice(0, MAX_INPUT);
  let output = '';
  let index = 0;
  const stack = [];
  const closeDownTo = name => {
    const position = stack.lastIndexOf(name);
    if (position === -1) return;
    while (stack.length > position) output += `</${stack.pop()}>`;
  };
  const skipElement = name => {
    const pattern = new RegExp(`</\\s*${name}\\s*>`, 'i');
    const rest = source.slice(index);
    const match = pattern.exec(rest);
    index += match ? match.index + match[0].length : rest.length;
  };

  while (index < source.length && output.length < MAX_OUTPUT) {
    const next = source.indexOf('<', index);
    if (next === -1) { output += escapeHtml(source.slice(index)); break; }
    if (next > index) output += escapeHtml(source.slice(index, next));
    index = next;

    if (source.startsWith('<!--', index)) {
      const end = source.indexOf('-->', index + 4);
      index = end === -1 ? source.length : end + 3;
      continue;
    }
    const end = source.indexOf('>', index);
    if (end === -1) { output += escapeHtml(source.slice(index)); break; }
    const tag = readTag(source.slice(index, end + 1));
    index = end + 1;
    if (!tag) continue;
    const { name, closing, selfClosing, attributes } = tag;

    if (DROP_WITH_CONTENT.has(name)) { if (!closing && !selfClosing) skipElement(name); continue; }

    const mapped = name === 'div' ? 'p' : name === 'b' ? 'strong' : name === 'i' ? 'em' : name;
    if (!ALLOWED.has(mapped)) continue;

    if (mapped === 'hr' || mapped === 'br') { output += mapped === 'hr' ? '<hr>' : '<br>'; continue; }
    if (closing) { closeDownTo(mapped); continue; }
    if (selfClosing) { output += mapped === 'span' ? '' : `<${mapped}></${mapped}>`; continue; }

    if (mapped === 'span') {
      const className = String(attributes.class || '').toLowerCase().split(/\s+/).filter(part => part === 'dialogue');
      if (!className.length) continue; // plain span: keep children, drop wrapper
      output += `<span class="${escapeAttr(className.join(' '))}">`;
      stack.push('span');
      continue;
    }
    output += `<${mapped}>`;
    stack.push(mapped);
  }
  while (stack.length) output += `</${stack.pop()}>`;
  return output.slice(0, MAX_OUTPUT);
}

/** Strip markup to readable text, preserving paragraph and line breaks. */
export function richTextToPlain(input) {
  if (typeof input !== 'string' || !input) return '';
  if (!looksLikeHtml(input)) return input;
  const text = input
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<hr\s*\/?>/gi, '\n* * *\n')
    .replace(/<\/(?:p|div|h[1-6]|li|blockquote|ul|ol)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Word count that understands both plain prose and editor HTML. */
export const countWords = value => richTextToPlain(value).split(/\s+/).filter(Boolean).length;
