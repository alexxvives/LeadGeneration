/**
 * Lightweight pitch formatting: HTML subset in the editor → HTML in drafts/send
 * (with plain-text fallback). Allowed tags: b/strong, i/em, u, ul/ol/li, br, div/p.
 *
 * Sanitization uses a strict allowlist tokenizer on every runtime (browser,
 * Node, Cloudflare Workers). There is no regex fallback that can leak tags.
 */

const ALLOWED = new Set([
  "B",
  "STRONG",
  "I",
  "EM",
  "U",
  "UL",
  "OL",
  "LI",
  "BR",
  "DIV",
  "P",
  "SPAN",
]);

/** Tags whose inner HTML is discarded entirely (not unwrapped). */
const DROP_CONTENT = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "TEXTAREA",
  "TITLE",
  "XMP",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "SVG",
  "MATH",
  "VIDEO",
  "AUDIO",
  "CANVAS",
  "HEAD",
  "LINK",
  "META",
  "BASE",
  "FORM",
  "INPUT",
  "BUTTON",
  "SELECT",
  "OPTION",
]);

const VOID_TAGS = new Set([
  "AREA",
  "BASE",
  "BR",
  "COL",
  "EMBED",
  "HR",
  "IMG",
  "INPUT",
  "LINK",
  "META",
  "PARAM",
  "SOURCE",
  "TRACK",
  "WBR",
]);

export function looksLikeHtml(input: string): boolean {
  return /<[a-z][\s\S]*>/i.test(input);
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Plain text → HTML fragment (newlines → <br>). */
export function plainToHtmlFragment(plain: string): string {
  const t = plain.replace(/\r\n/g, "\n").trim();
  if (!t) return "";
  return escapeHtml(t).replace(/\n/g, "<br>");
}

/** Collapse messy paste breaks; keep single/double line breaks. */
function tidyBreaks(html: string): string {
  return html
    .replace(/(?:<br\s*\/?>\s*){3,}/gi, "<br><br>")
    .replace(/(?:<br\s*\/?>\s*)+$/i, "")
    .replace(/^(?:<br\s*\/?>\s*)+/i, "")
    .trim();
}

type HtmlNode =
  | { type: "text"; value: string }
  | { type: "el"; tag: string; children: HtmlNode[] };

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

/**
 * Tokenize a HTML fragment into a tree. Attributes are discarded. Unknown
 * tags are kept as nodes so the walker can unwrap them; DROP_CONTENT tags
 * never contribute children.
 */
function parseHtmlFragment(html: string): HtmlNode[] {
  const root: HtmlNode[] = [];
  const stack: { tag: string; children: HtmlNode[] }[] = [
    { tag: "ROOT", children: root },
  ];
  const current = () => stack[stack.length - 1]!;

  const pushText = (raw: string) => {
    if (!raw) return;
    current().children.push({ type: "text", value: decodeBasicEntities(raw) });
  };

  let i = 0;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      pushText(html.slice(i));
      break;
    }
    if (lt > i) pushText(html.slice(i, lt));

    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    if (html.startsWith("<!", lt) || html.startsWith("<?", lt)) {
      const end = html.indexOf(">", lt + 2);
      i = end === -1 ? n : end + 1;
      continue;
    }

    const close = html[lt + 1] === "/";
    const nameStart = close ? lt + 2 : lt + 1;
    const nameMatch = /^[A-Za-z][A-Za-z0-9:-]*/.exec(html.slice(nameStart));
    if (!nameMatch) {
      pushText("<");
      i = lt + 1;
      continue;
    }
    const tag = nameMatch[0]!.toUpperCase();
    const tagEnd = html.indexOf(">", nameStart + nameMatch[0]!.length);
    if (tagEnd === -1) {
      pushText(html.slice(lt));
      break;
    }
    const rawTag = html.slice(lt, tagEnd + 1);
    const selfClosing = /\/\s*>$/.test(rawTag) || VOID_TAGS.has(tag);
    i = tagEnd + 1;

    if (close) {
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s]!.tag === tag) {
          stack.length = s;
          break;
        }
      }
      continue;
    }

    if (DROP_CONTENT.has(tag)) {
      if (!selfClosing) {
        const closer = new RegExp(`</${tag}\\s*>`, "i");
        const rest = html.slice(i);
        const m = closer.exec(rest);
        i = m ? i + m.index + m[0].length : n;
      }
      continue;
    }

    const node: HtmlNode = { type: "el", tag, children: [] };
    current().children.push(node);
    if (!selfClosing) stack.push({ tag, children: node.children });
  }
  return root;
}

function walkChildren(nodes: HtmlNode[]): string {
  let out = "";
  let prev = "";
  for (const node of nodes) {
    const chunk = walk(node);
    if (!chunk) continue;
    const block = node.type === "el" && (node.tag === "DIV" || node.tag === "P");
    if (
      block &&
      prev &&
      !/(?:<br\s*\/?>\s*)$/i.test(prev) &&
      !/^<(?:ul|ol|li)\b/i.test(chunk)
    ) {
      out += "<br>";
    }
    out += chunk;
    prev = chunk;
  }
  return out;
}

function walk(node: HtmlNode): string {
  if (node.type === "text") {
    // Re-escape so decoded `&lt;img…&gt;` cannot become live markup.
    return escapeHtml(node.value);
  }
  if (!ALLOWED.has(node.tag)) {
    return walkChildren(node.children);
  }
  if (node.tag === "BR") return "<br>";
  const inner = walkChildren(node.children);
  const t = node.tag.toLowerCase();
  if (t === "span") return inner;
  if (t === "div" || t === "p") {
    if (!inner.trim()) return "<br>";
    return `${inner}<br>`;
  }
  if (t === "li") return `<li>${inner}</li>`;
  return `<${t}>${inner}</${t}>`;
}

/**
 * Strip unsafe tags; keep a small formatting subset.
 * Block elements (div/p) become content + <br> so Word/Docs pastes keep line breaks.
 * Styles and attributes are dropped — tags are rebuilt without attributes.
 */
export function sanitizePitchHtml(html: string): string {
  return tidyBreaks(walkChildren(parseHtmlFragment(html)));
}

/**
 * Normalize pitch/body for draft storage + send: sanitize HTML, or wrap plain.
 */
export function normalizePitchHtml(input: string): string {
  const raw = input.replace(/\r\n/g, "\n").trim();
  if (!raw) return "";
  if (!looksLikeHtml(raw)) return plainToHtmlFragment(raw);
  return sanitizePitchHtml(raw);
}

/** Convert pitch HTML (or legacy plain) to email-safe plain text. */
export function richToPlain(input: string): string {
  const raw = input.replace(/\r\n/g, "\n").trim();
  if (!raw) return "";
  if (!looksLikeHtml(raw)) return raw;

  let s = raw;
  s = s.replace(/<\/p>\s*<p>/gi, "\n\n");
  s = s.replace(/<p[^>]*>/gi, "");
  s = s.replace(/<\/p>/gi, "\n\n");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<\/li>/gi, "\n");
  s = s.replace(/<li[^>]*>/gi, "• ");
  s = s.replace(/<\/?(ul|ol)[^>]*>/gi, "\n");
  s = s.replace(/<\/?(strong|b)>/gi, "");
  s = s.replace(/<\/?(em|i)>/gi, "");
  s = s.replace(/<\/?u>/gi, "");
  s = s.replace(/<[^>]+>/g, "");
  s = s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"');
  return s.replace(/\n{3,}/g, "\n\n").trim();
}

const TEMPLATE_PH_RE = /\{(company|lead_name|location|segment|city|website_domain)\}/gi;

/**
 * Tint `{company}` / `{lead_name}` / `{location}` in editor HTML.
 * Markers use data-ph so sanitizePitchHtml preserves them (no class attrs).
 */
export function highlightTemplatePlaceholders(html: string): string {
  if (!html) return "";
  // Unwrap prior markers so we don't nest.
  const bare = html.replace(/<span data-ph="1">(\{[^}]+\})<\/span>/gi, "$1");
  return bare.replace(
    TEMPLATE_PH_RE,
    '<span data-ph="1">{$1}</span>',
  );
}

/** Plain → minimal HTML for the editor (preserve newlines). */
export function plainToRich(plain: string): string {
  const t = plain.replace(/\r\n/g, "\n").trim();
  if (!t) return "";
  if (looksLikeHtml(t)) return sanitizePitchHtml(t);
  return t
    .split(/\n/)
    .map((line) => {
      const escaped = escapeHtml(line);
      return escaped || "<br>";
    })
    .join("<br>");
}

/** Sanitizer output can be entity-only (no tags) after a one-line edit. */
const NAMED_ENTITY_RE = /&(?:amp|lt|gt|quot|nbsp);/i;

/** Undo `&amp;amp;` from older editor passes that re-escaped stored HTML. */
function collapseDoubleEscapedEntities(html: string): string {
  let s = html;
  while (/&amp;(?:amp|lt|gt|quot);/i.test(s)) {
    s = s.replace(/&amp;/gi, "&");
  }
  return s;
}

/**
 * HTML for the contenteditable pitch/sign-off editor.
 * Stored values are already escaped (`&amp;`); treating them as plain text
 * would show `&amp;` on screen (`&amp;amp;` in the DOM).
 */
export function pitchHtmlForEditor(value: string): string {
  const raw = collapseDoubleEscapedEntities(value.replace(/\r\n/g, "\n"));
  if (!raw.trim()) return "";
  const asHtml =
    looksLikeHtml(raw) || NAMED_ENTITY_RE.test(raw)
      ? sanitizePitchHtml(raw)
      : plainToRich(raw);
  return highlightTemplatePlaceholders(asHtml);
}

/** Wrap body HTML in a minimal email document fragment for ESP `html` fields. */
export function toEmailHtmlDocument(bodyHtml: string): string {
  const inner = normalizePitchHtml(bodyHtml);
  if (!inner) return "";
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:14px;line-height:1.55;color:#111">${inner}</div>`;
}
