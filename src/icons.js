const paths = {
  inlineMath: '<path d="M4 6 1 12l3 6m16-12 3 6-3 6M9 9l6 6m0-6-6 6"/>',
  rule: '<path d="M3 12h18"/>',
  // An image to one side of the line, or in its middle.
  alignLeft:
    '<path d="M4 4v16"/><rect x="7" y="8" width="9" height="8" rx="1"/>',
  alignCenter:
    '<path d="M12 4v4m0 8v4"/><rect x="7" y="8" width="10" height="8" rx="1"/>',
  alignRight:
    '<path d="M20 4v16"/><rect x="8" y="8" width="9" height="8" rx="1"/>',
  highlight: '<path d="m14 3 7 7-8 8-7-7 8-8ZM6 11l-3 6 4 4 6-3M3 21h7"/>',
  textColor: '<path d="m6 17 6-14 6 14M8 12h8M4 21h16"/>',
  pencil: '<path d="m15 4 5 5M4 20l5-1L21 7a2 2 0 0 0-5-5L4 14Z"/>',
  undo: '<path d="M9 5 4 10l5 5M4 10h10a6 6 0 0 1 0 12"/>',
  redo: '<path d="m15 5 5 5-5 5m5-5H10a6 6 0 0 0 0 12"/>',
  listBullet: '<path d="M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1"/>',
  listOrdered:
    '<path d="M10 6h11M10 12h11M10 18h11M3 3h1v6M3 9h3M3 13c4-2 4 1 1 3l-1 2h4"/>',
  task: '<rect x="3" y="5" width="7" height="7" rx="1"/><path d="m4 8 2 2 5-6M14 8h7M3 18h18"/>',
  quote:
    '<path d="M10 6H4v7h6V6Zm0 7c0 4-2 6-5 6M20 6h-6v7h6V6Zm0 7c0 4-2 6-5 6"/>',
  codeBlock:
    '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m8 9-3 3 3 3m8-6 3 3-3 3m-3-7-2 10"/>',
  link: '<path d="m10 14 4-4m-6 2-2 2a4 4 0 0 0 6 6l3-3m1-5 2-2a4 4 0 0 0-6-6L9 7"/>',
  image:
    '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-5 4 4 4-6 5 7"/>',
  table:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M3 14h18M9 4v16M15 4v16"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  export:
    '<path d="M12 15V3m-4 4 4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>',
  width: '<path d="M3 5v14M21 5v14M6 12h12m-9-3-3 3 3 3m6-6 3 3-3 3"/>',
  chevronLeft: '<path d="m14 6-6 6 6 6"/>',
  chevronRight: '<path d="m10 6 6 6-6 6"/>',
  outline: '<path d="M8 6h13M8 12h13M8 18h9M3 6h.1M3 12h.1M3 18h.1"/>',
  foldExpand:
    '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M12 9v6M9 12h6"/>',
  foldCollapse:
    '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 12h6"/>',
  settings:
    '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3" fill="var(--panel)"/><circle cx="15" cy="17" r="3" fill="var(--panel)"/>',
  eye: '<path d="M2.5 12c2.6-4.5 5.7-6.8 9.5-6.8s6.9 2.3 9.5 6.8c-2.6 4.5-5.7 6.8-9.5 6.8S5.1 16.5 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  sidebar:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M5.7 8h.6m-.6 4h.6m-.6 4h.6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/><path d="M9.5 21v-6h5v6"/>',
  // Note properties (properties.js): a date, a time, a tag, text, a notebook.
  calendar:
    '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4m8-4v4"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  tag: '<path d="M3.5 12.5V4.5a1 1 0 0 1 1-1h8l8 8-9 9-8-8Z"/><circle cx="8.5" cy="8.5" r="1.3"/>',
  text: '<path d="M5 7V5h14v2M12 5v14m-3 0h6"/>',
  notebook:
    '<path d="M6 3.5h12a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H6Z"/><path d="M9 3.5v17M4 8h4m-4 4h4m-4 4h4"/>',
  // The format toolbar's properties button: a card of name/value rows.
  properties:
    '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M7 9.5h3m3 0h4M7 14.5h3m3 0h4"/>',
  minus: '<path d="M5 12h14"/>',
  // Links coming in from elsewhere: an arrow into a margin.
  backlink: '<path d="M20 12H9m4-5-5 5 5 5M4 5v14"/>',
  close: '<path d="m6.5 6.5 11 11m0-11-11 11"/>',
  folder:
    '<path d="M3 8V5.5A1.5 1.5 0 0 1 4.5 4H9l2 3h8.5A1.5 1.5 0 0 1 21 8.5v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5V8Z"/><path d="M3 10h18"/>',
  open: '<path d="M14 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5M13 11l8-8m-6 0h6v6"/>',
  save: '<path d="M18 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-3Z"/><path d="M7 3v6h9V3M7 21v-7h10v7M13 5v2"/>',
  refresh:
    '<path d="M20 9a8.3 8.3 0 0 0-14-3L3 9m0-5v5h5M4 15a8.3 8.3 0 0 0 14 3l3-3m0 5v-5h-5"/>',
  fullScreen: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
  exitFullScreen: '<path d="M9 4v5H4m11-5v5h5m0 6h-5v5m-6 0v-5H4"/>',
  minimize: '<path d="M6.5 12h11"/>',
  maximize: '<rect x="6.5" y="6.5" width="11" height="11" rx="1"/>',
  restore:
    '<rect x="6.5" y="8.5" width="9" height="9" rx="1"/><path d="M9 6.5h7.5a1 1 0 0 1 1 1V15"/>',
  theme:
    '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" stroke="none"/>',
  // Comment threads: a speech bubble.
  comment:
    '<path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8l-4 3.5V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z"/>',
  // AI proposals: a four-pointed spark.
  spark:
    '<path d="M12 3.5c.7 4.6 2.4 6.3 7 7-4.6.7-6.3 2.4-7 7-.7-4.6-2.4-6.3-7-7 4.6-.7 6.3-2.4 7-7Z"/><path d="M19 3v3M17.5 4.5h3"/>',
};

export function icon(name) {
  const content = Object.hasOwn(paths, name) ? paths[name] : "";
  return content
    ? `<svg class="ui-icon" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${content}</svg>`
    : "";
}
