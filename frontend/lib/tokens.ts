// Expression tokens: tags such as <laugh> or <short pause> shown as coloured pills inside the text.
// The script itself stays plain text with <tag> markers, which is what the TTS request receives.
// These are DOM helpers for the contenteditable script editor; components/TokenText.tsx draws the same pills
// for read-only text.

export const TAGS: [string, string][] = [
  ["short pause", "t-pause"],
  ["laugh", "t-laugh"],
  ["sigh", "t-sigh"],
  ["gasp", "t-gasp"],
  ["breath", "t-breath"],
  ["cough", "t-cough"],
];
export const TAG_RE = /<([a-z][a-z \-]{0,29})>/gi;
export const tagIcon = (tag: string) =>
  TAGS.find(([t]) => t === tag.toLowerCase())?.[1] || "s-custom";
export const tagTone = (tag: string) => {
  const t = tag.toLowerCase();
  if (t.includes("pause")) return "pause";
  return TAGS.some(([x]) => x === t) ? t : "custom";
};

const SVG_NS = "http://www.w3.org/2000/svg";

export function tokenNode(tag: string) {
  const node = document.createElement("span");
  node.className = `tok tok-${tagTone(tag)}`;
  node.setAttribute("contenteditable", "false");
  node.setAttribute("data-tag", tag);
  node.setAttribute("title", `<${tag}>`);
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", `#i-${tagIcon(tag)}`);
  svg.append(use);
  node.append(svg, document.createTextNode(tag));
  return node;
}

/** Text with <tag> markers split into parts: plain strings and { tag } for each token. */
export function tokenParts(
  text: string | null | undefined,
): (string | { tag: string })[] {
  const str = String(text || "");
  const out: (string | { tag: string })[] = [];
  let last = 0;
  for (const m of str.matchAll(TAG_RE)) {
    if (m.index! > last) out.push(str.slice(last, m.index));
    out.push({ tag: m[1] });
    last = m.index! + m[0].length;
  }
  if (last < str.length) out.push(str.slice(last));
  return out;
}

/** Text with <tag> markers -> nodes (text and token pills). */
export function tokenize(text: string | null | undefined): Node[] {
  return tokenParts(text).map((p) =>
    typeof p === "string" ? document.createTextNode(p) : tokenNode(p.tag),
  );
}

// ---------------------------------------------------------------------------
// Editable field

const nodeLength = (n: Node): number =>
  n.nodeType === 3
    ? (n as Text).data.length
    : (n as HTMLElement).dataset?.tag
      ? (n as HTMLElement).dataset.tag!.length + 2
      : n.nodeName === "BR"
        ? 1
        : (n.textContent || "").length;

/** Field contents -> plain text with <tag> markers. */
export function serialize(root: Node) {
  let out = "";
  const walk = (node: Node, isLast: boolean) => {
    for (const [i, n] of [...node.childNodes].entries()) {
      const last = isLast && i === node.childNodes.length - 1;
      if (n.nodeType === 3) out += (n as Text).data;
      else if ((n as HTMLElement).dataset?.tag)
        out += `<${(n as HTMLElement).dataset.tag}>`;
      else if (n.nodeName === "BR") {
        if (!last) out += "\n";
      } else {
        if (n.nodeName === "DIV" && out && !out.endsWith("\n")) out += "\n";
        walk(n, last);
      }
    }
  };
  walk(root, true);
  return out;
}

/** Caret position as an offset into serialize(root), or null if the caret is elsewhere. */
export function getCaret(root: Node): number | null {
  const sel = getSelection();
  if (!sel || !sel.rangeCount || !root.contains(sel.anchorNode)) return null;
  const { startContainer, startOffset } = sel.getRangeAt(0);
  let off = 0;
  let found: number | null = null;
  const walk = (node: Node) => {
    for (const [i, n] of [...node.childNodes].entries()) {
      if (found !== null) return;
      if (node === startContainer && i === startOffset) {
        found = off;
        return;
      }
      if (n === startContainer && n.nodeType === 3) {
        found = off + startOffset;
        return;
      }
      if (
        n.nodeType === 1 &&
        !(n as HTMLElement).dataset.tag &&
        n.nodeName !== "BR"
      )
        walk(n);
      else off += nodeLength(n);
    }
    if (found === null && node === startContainer) found = off;
  };
  walk(root);
  return found ?? off;
}

export function setCaret(root: Node, offset: number) {
  const range = document.createRange();
  let left = offset;
  let placed = false;
  for (const [i, n] of [...root.childNodes].entries()) {
    const len = nodeLength(n);
    if (n.nodeType === 3 && left <= len) {
      range.setStart(n, left);
      placed = true;
      break;
    }
    if (n.nodeType !== 3 && left === 0) {
      range.setStart(root, i);
      placed = true;
      break;
    }
    left -= len;
  }
  if (!placed) range.setStart(root, root.childNodes.length);
  range.collapse(true);
  const sel = getSelection();
  if (!sel) return;
  sel.removeAllRanges();
  sel.addRange(range);
}

/** Replace the field's contents with tokenized text. */
export function renderField(root: HTMLElement, text: string) {
  root.replaceChildren(...tokenize(text));
  root.classList.toggle("is-empty", !text);
}

/** True if any typed or pasted <tag> is still plain text and should become a token. */
export const hasRawTags = (root: Node) =>
  [...root.childNodes].some(
    (n) =>
      n.nodeType === 3 && new RegExp(TAG_RE.source, "i").test((n as Text).data),
  );
