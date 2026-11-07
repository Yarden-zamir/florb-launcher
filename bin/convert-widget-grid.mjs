// Converts the Android widget panes of a layout of Florb 2.9 or earlier to the cell grid (README R59).
// `bin/florb-remote.mjs convert-widget-grid` runs it against the sync server. The app has no code for the old shape:
// a phone with the grid reads an old Android widget pane as a broken layout.
//
// `appWidgets: ["<package>/<class>", ...]` (a column, top to bottom) becomes the default grid of 4 columns and 6 rows
// on one screen. Each provider gets a box of 4 × 2 cells, top to bottom, with the id `w<n>`; more than 3 providers add
// rows, so the pane scrolls. The phone keeps no widget of the old column: each box shows "Tap to add … again".

const COLUMNS = 4;
const SCREEN_ROWS = 6;
const BOX_ROWS = 2;

/** The grid of one old column of providers. */
export function gridOf(providers) {
  if (!Array.isArray(providers) || providers.some(provider => typeof provider !== 'string')) {
    throw new Error('appWidgets is not a list of provider names');
  }
  return {
    columns: COLUMNS,
    rows: Math.max(SCREEN_ROWS, BOX_ROWS * providers.length),
    screenRows: SCREEN_ROWS,
    gap: 8,
    margin: 8,
    padding: false,
    radius: 0,
    items: providers.map((provider, index) => ({ id: `w${index + 1}`, col: 0, row: BOX_ROWS * index, w: COLUMNS, h: BOX_ROWS, widgets: [provider] })),
  };
}

/** The layout with each old Android widget pane as a grid. The same object when it has none. */
export function convertWidgetGrid(config) {
  if (!Array.isArray(config?.panes)) {
    throw new Error('the layout has no panes');
  }
  if (!config.panes.some(pane => Array.isArray(pane.appWidgets))) {
    return config;
  }
  return { ...config, panes: config.panes.map(pane => (Array.isArray(pane.appWidgets) ? { ...pane, appWidgets: gridOf(pane.appWidgets) } : pane)) };
}
