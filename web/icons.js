'use strict';
const iconPaths = {
  preview:
    'M9 6H7.2C5.1 6 4 7.1 3.5 9.1L2 16a2.7 2.7 0 0 0 4.5 2.5L9.2 16h5.6l2.7 2.5A2.7 2.7 0 0 0 22 16l-1.5-6.9C20 7.1 18.9 6 16.8 6H9ZM6 11h4m-2-2v4m7-1h.1m2.2-2h.1',
  phone:
    'M7 2.8h10a1.5 1.5 0 0 1 1.5 1.5v15.4a1.5 1.5 0 0 1-1.5 1.5H7a1.5 1.5 0 0 1-1.5-1.5V4.3A1.5 1.5 0 0 1 7 2.8ZM10 18.4h4',
  landscape:
    'M4 5.5h16a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 17V7A1.5 1.5 0 0 1 4 5.5Zm14.5 5v3',
  folder:
    'M3 18.4V5.8A1.8 1.8 0 0 1 4.8 4h5l2.5 2.8H19a2 2 0 0 1 2 2v9.6a1.6 1.6 0 0 1-1.6 1.6H4.6A1.6 1.6 0 0 1 3 18.4ZM3 10h18',
  tracking: 'M2 12h5l3-9 4 18 3-9h5',
  history: 'M3 11a9 9 0 1 1 2.3 7M3 5v6h5M12 7v5l3.5 2',
  export: 'M12 3v12m-5-5 5 5 5-5M4 15v4a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-4',
  box: 'm12 2 9 5v10l-9 5-9-5V7l9-5Zm9 5-9 5-9-5m9 5v10M7 4.8l9 5',
  down: 'm6 9 6 6 6-6',
  right: 'm9 6 6 6-6 6',
  left: 'm15 6-6 6 6 6',
  swap: 'm8 9 4-4 4 4M8 15l4 4 4-4',
  plus: 'M12 5v14M5 12h14',
  close: 'm6 6 12 12M18 6 6 18',
  check: 'm4 12 5 5 11-11',
  help: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM9.3 9.2a2.7 2.7 0 1 1 4.4 2.1c-1.3 1.1-1.7 1.2-1.7 2.7m0 3h.01',
  info: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM12 16.5V11M12 7.5h.01',
  screen: 'M4 4h16q1 0 1 1v11q0 1-1 1H4q-1 0-1-1V5q0-1 1-1Zm8 13v3m-4 0h8',
  guide: 'M12 6c-2-2-6-2.5-10-1v14c4-1.5 8-1 10 1 2-2 6-2.5 10-1V5c-4-1.5-8-1-10 1Zm0 0v14',
  code: 'm7 7-5 5 5 5m10-10 5 5-5 5M14.5 4l-5 16',
  options:
    'M3 7h4m5 0h9M3 17h9m5 0h4M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
  refresh: 'M20 11a8 8 0 1 0-1.8 6.1M20 5v6h-6',
  reset: 'M4 11a8 8 0 1 1 1.8 6.1M4 5v6h6',
  full: 'M3.5 9V3.5H9m6 0h5.5V9m0 6v5.5H15m-6 0H3.5V15',
  shrink: 'M9 3v6H3m12-6v6h6m0 6h-6v6m-6 0v-6H3',
  success: 'M21.4 12a9.4 9.4 0 1 1-18.8 0 9.4 9.4 0 1 1 18.8 0ZM8 12l2.6 2.7 5.6-5.9',
  warning:
    'm10.5 4-8 14A1.7 1.7 0 0 0 4 20.5h16a1.7 1.7 0 0 0 1.5-2.5l-8-14a1.7 1.7 0 0 0-3 0ZM12 9v4m0 3.4h.01',
  copy: 'M8 10q0-2 2-2h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2ZM16 5a2 2 0 0 0-2-2H5Q3 3 3 5v9q0 2 2 2',
  link: 'M10 13a4.5 4.5 0 0 0 6.8.8l3.4-3.4a4.6 4.6 0 0 0-6.6-6.6l-2.1 2.1M14 11a4.5 4.5 0 0 0-6.8-.8l-3.4 3.4a4.6 4.6 0 0 0 6.6 6.6l2.1-2.1',
  edit: 'm15.5 5.5 3 3M4 20l4.7-1 12-12q.8-.8 0-1.6l-2.1-2.1q-.8-.8-1.6 0l-12 12Z',
  menu: 'M3 6h18M3 12h18M3 18h18',
  log: 'M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2Zm2 5 3 3-3 3m6 0h5',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15.5 15.5 21 21',
  trash: 'M4 6h16M9 6V3h6v3m-9 0 1 15h10l1-15m-8 4v7m4-7v7',
  file: 'M6 2.5h8l5 5v14H5v-19ZM14 3v5h5M8.5 12H15m-6.5 4H15',
  arrow: 'm6 12h12m-5-5 5 5-5 5',
};
function ico(name, size = 18) {
  return (
    '<svg class="ico i-' +
    name +
    '" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
    iconPaths[name] +
    '"/></svg>'
  );
}
const marks = {
  applovin:
    '<path d="M12 22 8 30H2L13 5q3-5 6 0l12 25h-7L16 12l-2 4h3l3 6z" fill="#4197ff"/><path d="m16 12 3-7 12 25h-7Z" fill="#67c7ff"/>',
  google:
    '<path stroke="#fabc04" stroke-width="9" stroke-linecap="round" d="M7 25 16 7"/><path stroke="#4285f4" stroke-width="9" stroke-linecap="round" d="m16 7 10 18"/><circle fill="#34a853" cx="7" cy="25" r="4.6"/>',
  unity:
    '<path fill="currentColor" d="m17 2 11.5 6.6-5 3-4-2.3v5.1l4.5 2.4V12l5-2.7v13.4l-12-7zm-2 0L3.5 8.6l5 3 4-2.3v5.1L8 16.8V12L3 9.3v13.4l12-7zm1 15-12 7 11.2 6.5v-5.8l-4-2.3 4.8-2.7 4.8 2.7-4 2.3v5.8L28 24Z"/>',
  mintegral: '<path fill="#ff6942" d="M2 25V9l6-4v16zm8-1V8l6 4v16zm8 0V8l6-4v16zm8-3V5l5 3v16Z"/>',
  liftoff:
    '<path fill="#46d4b2" d="M3 26V15L17 3v10zm11 2V17l15-13v11Z"/><path fill="#3bb9f6" d="m20 28 9-8v8Z"/>',
  moloco:
    '<g stroke-width="4.1" fill="none"><path stroke="#5ad9ff" d="M5 10c3-6 10-7 15 0l6 9c4 7-4 12-9 5l-8-12C3 4 0 17 5 23s8-1 12-6"/><path stroke="#7289ff" d="M14 13 18 8c6-8 15 2 9 12-3 5-6 7-10 3L9 12"/></g>',
};
function mark(id, size = 22) {
  return (
    '<svg class="mark" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 32 32" aria-hidden="true">' +
    (marks[id] || '') +
    '</svg>'
  );
}
