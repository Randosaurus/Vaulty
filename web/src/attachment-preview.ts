import { h } from "./ui";
import { decodeText, parseCsv, cellText, type Rows } from "./attachment-text";
import type { SafeNode } from "./safe-tree";
import { officePreview } from "./office";

/** Builds the inert tree from the office worker (safe-tree.ts) as page elements. */
function build(nodes: SafeNode[]): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const append = (parent: Node, node: SafeNode) => {
    if (typeof node === "string") { parent.appendChild(document.createTextNode(node)); return; }
    if ("img" in node) { parent.appendChild(h("img", { src: node.img, alt: node.alt })); return; }
    const element = document.createElement(node.tag);
    for (const [name, value] of Object.entries(node.attrs ?? {})) element.setAttribute(name, value);
    for (const child of node.children) append(element, child);
    parent.appendChild(element);
  };
  for (const node of nodes) append(fragment, node);
  return fragment;
}

function tableView(data: Rows, cut = false): HTMLElement {
  const box = h("div", { class: "attachment-table" });
  if (!data.length) { box.append(h("p", {}, "Keine Tabelle vorhanden.")); return box; }
  const rows = data.slice(0, 200);
  box.append(h("table", {}, h("tbody", {}, rows.map((row) => h("tr", {}, row.slice(0, 40).map((cell) => h("td", {}, cellText(cell))))))));
  if (cut || data.length > 200 || rows.some((row) => row.length > 40)) {
    box.append(h("p", { class: "muted" }, "Vorschau auf 200 Zeilen und 40 Spalten begrenzt."));
  }
  return box;
}

export async function attachmentPreview(filename: string, bytes: Uint8Array<ArrayBuffer>): Promise<Node> {
  const ext = filename.toLowerCase().split(".").at(-1);
  if (ext === "txt") {
    const text = decodeText(bytes.subarray(0, 256000));
    return h("pre", {}, text + (bytes.length > 256000 ? "\n… (gekürzt)" : ""));
  }
  if (ext === "csv") return tableView(parseCsv(decodeText(bytes.subarray(0, 2_000_000)), 201));
  // Markdown, Word and Excel: read in the office worker with a time limit (office.ts).
  const preview = await officePreview(filename, bytes);
  if (preview.kind === "html") {
    const result = h("div", {});
    result.append(build(preview.nodes));
    if (preview.cut) result.append(h("p", { class: "muted" }, "Vorschau gekürzt."));
    return result;
  }
  const { sheets } = preview;
  const chosen = h("select", { "aria-label": "Tabellenblatt" }, sheets.map((sheet, i) => h("option", { value: i }, sheet.name)));
  const tableBox = h("div");
  const draw = () => {
    const sheet = sheets[Number(chosen.value)];
    tableBox.replaceChildren(tableView(sheet?.rows ?? [], sheet?.cut));
  };
  chosen.addEventListener("change", draw);
  draw();
  const box = h("div", { class: "attachment-sheets" }, chosen, tableBox);
  if (preview.cut) box.append(h("p", { class: "muted" }, "Nicht alle Blätter werden angezeigt."));
  return box;
}
