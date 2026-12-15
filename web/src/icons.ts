// Simple monochrome line icons (24x24, stroke = currentColor). No emoji, no colors.

const PATHS: Record<string, string> = {
  all: '<path d="M4 6h5l2 2h9v11H4z"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 19 4M16 7l2 2M14 9l2 2"/>',
  contract: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  bank: '<path d="M12 3l9 5H3z"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18"/>',
  cash: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 13h18"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  home: '<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/>',
  health: '<path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/><path d="M8.5 12h2l1-2 2 4 1-2h1"/>',
  id: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M14 10h4M14 14h4M6 16.5c.6-1.4 1.7-2 3-2s2.4.6 3 2"/>',
  folder: '<path d="M4 6h5l2 2h9v11H4z"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  box: '<path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v8"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 6-2 7-2 8h16c0-1-2-2-2-8M10 20h4"/>',
  sparkles: '<path d="M10 3c0 5-2 7-7 7 5 0 7 2 7 7 0-5 2-7 7-7-5 0-7-2-7-7zM18 13v6M15 16h6"/>',
  devices: '<path d="M13 16H3V5h17v5M7 20h6M10 16v4"/><rect x="16" y="12" width="5" height="9" rx="1"/>',
  "folder-heart": '<path d="M4 6h5l2 2h9v11H4z"/><path d="M12 16s-3-1.6-3-3.1a1.6 1.6 0 0 1 3-.8 1.6 1.6 0 0 1 3 .8c0 1.5-3 3.1-3 3.1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  fullscreen: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/>',
  logout: '<path d="M14 8V5H5v14h9v-3"/><path d="M10 12h10M17 9l3 3-3 3"/>',
  settings: '<path d="M9.87,5.02 10.3,2.35 13.7,2.35 14.13,5.02 15.43,5.55 17.62,3.97 20.03,6.38 18.45,8.57 18.98,9.87 21.65,10.3 21.65,13.7 18.98,14.13 18.45,15.43 20.03,17.62 17.62,20.03 15.43,18.45 14.13,18.98 13.7,21.65 10.3,21.65 9.87,18.98 8.57,18.45 6.38,20.03 3.97,17.62 5.55,15.43 5.02,14.13 2.35,13.7 2.35,10.3 5.02,9.87 5.55,8.57 3.97,6.38 6.38,3.97 8.57,5.55z"/><circle cx="12" cy="12" r="2.7"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  crop: '<path d="M7 3v14h14M3 7h14v14"/>',
  file: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/>',
  // a sheet with a blacked-out line: "streng vertraulich" (Schwärzen)
  confidential: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/><rect x="9.5" y="12" width="7" height="3" fill="currentColor"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  up: '<path d="M5 15l7-7 7 7"/>',
  down: '<path d="M5 9l7 7 7-7"/>',
  pages: '<path d="M8 7V4h11v13h-3"/><path d="M5 7h11v13H5z"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  // tilted like a pin stuck in a board: head top right, needle bottom left
  pin: '<g transform="rotate(45 12 12)"><path d="M9 3h6l-1 6 3 3v2H7v-2l3-3z"/><path d="M12 14v7"/></g>',
  "pin-filled": '<g transform="rotate(45 12 12)"><path d="M9 3h6l-1 6 3 3v2H7v-2l3-3z" fill="currentColor"/><path d="M12 14v7"/></g>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.9-4M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.9 4M20 20v-4h-4"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  print: '<path d="M7 9V4h10v5"/><rect x="4" y="9" width="16" height="7" rx="1.5"/><path d="M7 14h10v6H7z"/>',
};

export function icon(name: keyof typeof PATHS | string, size = 18): SVGSVGElement {
  const tpl = document.createElement("template");
  tpl.innerHTML =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" ` +
    `stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
    `${PATHS[name] ?? ""}</svg>`;
  return tpl.content.firstElementChild as SVGSVGElement;
}
