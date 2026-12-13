// HTML of a Word or Markdown attachment turned into a small, inert tree for the preview: only a fixed set
// of tags, no URLs, scripts, styles or attributes (besides colspan/rowspan and Word's own embedded images).
// Built in the office worker (office.ts), so a file that keeps the HTML parser busy never freezes the page;
// the page then only creates these few elements (attachment-preview.ts).
// Pure module (no DOM): also runs in Node for tests.

import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";

export type SafeNode = string | { tag: string; attrs?: Record<string, string>; children: SafeNode[] } | { img: string; alt: string };

const TAGS = new Set("p br h1 h2 h3 h4 h5 h6 ul ol li table thead tbody tr th td blockquote strong em b i pre code hr sub sup del".split(" "));
const OMIT = new Set(["script", "style", "svg", "iframe", "object", "embed", "template"]);
/** Elements the preview shows at most; a longer document is cut there. */
export const MAX_NODES = 50_000;

export function safeTree(html: string, wordImages = false): { nodes: SafeNode[]; cut: boolean } {
  const tree = parseFragment(html);
  let count = 0;
  let cut = false;
  function convert(node: DefaultTreeAdapterTypes.ChildNode, depth: number, out: SafeNode[]): void {
    if (depth > 100 || cut) return;
    if (++count > MAX_NODES) { cut = true; return; }
    if ("value" in node) { out.push(node.value); return; }
    if (!("tagName" in node) || OMIT.has(node.tagName)) return;
    if (node.tagName === "img") {
      const src = node.attrs.find((attribute) => attribute.name === "src")?.value;
      if (wordImages && src && /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(src)) {
        out.push({ img: src, alt: node.attrs.find((a) => a.name === "alt")?.value || "Bild" });
      }
      return;
    }
    let target = out;
    if (TAGS.has(node.tagName)) {
      const element: SafeNode = { tag: node.tagName, children: [] };
      if (node.tagName === "td" || node.tagName === "th") {
        for (const attr of node.attrs) {
          if (["colspan", "rowspan"].includes(attr.name) && /^[1-9]\d?$/.test(attr.value)) (element.attrs ??= {})[attr.name] = attr.value;
        }
      }
      out.push(element);
      target = element.children;
    }
    for (const child of node.childNodes) convert(child, depth + 1, target);
  }
  const nodes: SafeNode[] = [];
  for (const child of tree.childNodes) convert(child, 0, nodes);
  return { nodes, cut };
}
