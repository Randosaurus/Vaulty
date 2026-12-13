// Sorting and grouping of letter lists: by date (newest first, one group per year) or
// A–Z by title (one group per first letter). Pure module: also runs in Node for tests.

export type SortMode = "date" | "alpha";

export interface Sortable {
  title: string;
  /** Date of the letter, or when it was filed if the letter has none ("YYYY-MM-DD…"). */
  date: string;
}

export interface Group<T> {
  label: string;
  items: T[];
}

/** "Ärger" -> "A", "über" -> "U", "1&1" -> "#". */
export function initial(title: string): string {
  const first = title.trim().normalize("NFD").replace(/[̀-ͯ]/g, "").charAt(0).toLocaleUpperCase("de-DE");
  return /[A-Z]/.test(first) ? first : "#";
}

const collator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

export function groupLetters<T>(items: T[], mode: SortMode, view: (item: T) => Sortable): Group<T>[] {
  const rows = items.map((item) => ({ item, ...view(item) }));
  if (mode === "alpha") {
    rows.sort((a, b) => collator.compare(a.title, b.title) || b.date.localeCompare(a.date));
  } else {
    rows.sort((a, b) => b.date.localeCompare(a.date) || collator.compare(a.title, b.title));
  }
  const groups: Group<T>[] = [];
  for (const row of rows) {
    const label = mode === "alpha" ? initial(row.title) : /^\d{4}/.test(row.date) ? row.date.slice(0, 4) : "Ohne Datum";
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(row.item);
    else groups.push({ label, items: [row.item] });
  }
  // "#" (numbers, signs) after Z, like in a phone book
  if (mode === "alpha") groups.sort((a, b) => (a.label === "#" ? 1 : 0) - (b.label === "#" ? 1 : 0));
  return groups;
}
