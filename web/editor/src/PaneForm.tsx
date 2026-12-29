/** Edits one pane: its name, address, hosts and flags. The server checks the result with `validateConfig` (RC2). */
import { PANE_CODE_LIMIT, defaultAppHosts, hostMatches, httpsHost, isAndroidWidgetPane, isHomePane, isWidgetPane, launcherPaneKind, movePane, paneAt, withCode, type Config, type PaneSpec, type SitePaneSpec } from '../../../src/config';
import { useState } from 'preact/hooks';
import { withPortalOnHome } from '../../../src/portals';
import { candidateCells, hostList, putPane, removePane, type Edit } from './layout';
import { APP_WIDGET_GRID_LIMITS, backgroundChoice, resizeGrid, withBackground, withBackgroundChoice, type AppWidgetGrid, type BackgroundChoice } from '../../../src/appWidgetGrid';
import { colorParts, paneColor, type PaneColor } from '../../../src/color';
import { Button, CodeField, Field, SectionLabel, Segmented, Stepper, Switch } from './ui';
import { WidgetFields } from './WidgetFields';

/** A new start address keeps its pages in the pane: like the phone's pane editor, add the site's whole domain when no listed host matches. */
function withAddress(pane: SitePaneSpec, url: string): SitePaneSpec {
  const host = httpsHost(url);
  const appHosts = host === null || pane.appHosts.some(pattern => hostMatches(host, pattern)) ? pane.appHosts : [...new Set([...defaultAppHosts(host), ...pane.appHosts])];
  return { ...pane, url: url.trim(), appHosts };
}

export function PaneForm({ config, pane, edit, onRemoved }: { config: Config; pane: PaneSpec; edit: Edit; onRemoved: () => void }) {
  const home = isHomePane(pane);
  const set = (next: PaneSpec) => edit(current => putPane(current, next));
  const [portalProblem, setPortalProblem] = useState<string | null>(null);
  return (
    <div class="panel-body">
      <SectionLabel>{pane.at === null ? 'Off-map pane: it opens only from a gesture' : `Pane at ${pane.at.x}, ${pane.at.y}`}</SectionLabel>
      <Field label="Name" tip="The name in the settings and the page map." value={pane.label} onCommit={label => set({ ...pane, label: label.trim() })} />
      {isWidgetPane(pane) ? (
        <WidgetFields widget={pane.widget} onChange={widget => set({ ...pane, widget })} />
      ) : isAndroidWidgetPane(pane) ? (
        <AppWidgetGridFields grid={pane.appWidgets} onChange={appWidgets => set({ ...pane, appWidgets })} />
      ) : (
        <SiteFields pane={pane} set={set} />
      )}
      {portalProblem !== null && <p class="muted small">{portalProblem}</p>}
      <div class="row-end">
        {!home && (
          <Button
            tip={pane.at === null ? 'Put this pane on the first free cell next to the others.' : 'Take this pane off the map: it opens only from a gesture (R56).'}
            onClick={() => edit(current => movePane(current, pane.id, pane.at === null ? candidateCells(config).find(cell => paneAt(config, cell) === undefined) ?? null : null))}
          >
            {pane.at === null ? 'Put on the map' : 'Take off the map'}
          </Button>
        )}
        {!home && (
          <Button
            tip="Show this pane on Home in a portal (R68), at the free place nearest to the top left. A pane on the map then leaves its map cell on the phone."
            onClick={() =>
              edit(current => {
                const result = withPortalOnHome(current, pane.id);
                setPortalProblem(result.kind === 'problem' ? result.message : null);
                return result.kind === 'ok' ? result.config : null;
              })
            }
          >
            Put on Home as a portal
          </Button>
        )}
        <Button
          danger
          disabled={home}
          tip={home ? 'Home (0, 0) always needs a pane. Move another pane here first.' : 'Remove this pane from the map. A grid pane also loses its tiles. Undo brings it back.'}
          onClick={() => {
            edit(current => removePane(current, pane.id));
            onRemoved();
          }}
        >
          Remove pane
        </Button>
      </div>
    </div>
  );
}

/** The fields of a website or a bundled launcher pane. */
function SiteFields({ pane, set }: { pane: SitePaneSpec; set: (pane: PaneSpec) => void }) {
  const bundled = launcherPaneKind(pane) !== null;
  return (
    <>
      {bundled ? (
        <p class="muted small">
          A bundled launcher pane: <code>{pane.url.split('/').at(-1)}</code>. Its address and hosts are fixed.
        </p>
      ) : (
        <>
          <Field
            label="Address"
            tip="The start page. It must be https and on one of the hosts below."
            value={pane.url}
            mono
            invalid={httpsHost(pane.url) === null}
            onCommit={url => set(withAddress(pane, url))}
          />
          <Field
            label="Pages in this pane"
            tip="Host names, comma separated. *.example.com covers every subdomain. Other links open in the browser."
            value={pane.appHosts.join(', ')}
            mono
            onCommit={text => set({ ...pane, appHosts: hostList(text) })}
          />
          <Field
            label="Sign-in pages"
            tip="Hosts of sign-in pages. They open in the pane with an address bar."
            value={pane.signInHosts.join(', ')}
            mono
            onCommit={text => set({ ...pane, signInHosts: hostList(text) })}
          />
          <Switch label="Desktop site" tip="Ask the site for its desktop layout." checked={pane.desktopMode} onChange={desktopMode => set({ ...pane, desktopMode })} />
          <Switch
            label="Acts as a launcher"
            tip="Only for a site that you trust: its start page gets the installed apps, can open apps and keeps its data in the layout (R20)."
            checked={pane.launcher}
            onChange={launcher => set({ ...pane, launcher })}
          />
          {pane.hiddenElements.length > 0 && (
            <>
              <SectionLabel>Hidden parts</SectionLabel>
              <ul class="plain-list">
                {pane.hiddenElements.map(selector => (
                  <li key={selector}>
                    <code>{selector}</code>
                    <Button tip="Show this part of the site again." onClick={() => set({ ...pane, hiddenElements: pane.hiddenElements.filter(item => item !== selector) })}>
                      Show
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <SectionLabel>Own CSS and script</SectionLabel>
      <CodeField
        label="CSS"
        tip="Added as a style sheet at the start of every page of this pane's site (R35)."
        value={pane.css ?? ''}
        limit={PANE_CODE_LIMIT}
        onCommit={css => set(withCode(pane, css, pane.script ?? ''))}
      />
      <CodeField
        label="Script"
        tip="Runs at the start of every page of this pane's site, before the site's own scripts (R35)."
        value={pane.script ?? ''}
        limit={PANE_CODE_LIMIT}
        onCommit={script => set(withCode(pane, pane.css ?? '', script))}
      />
      <p class="banner warn">
        {bundled
          ? 'The script runs inside this launcher page with all its rights: the apps, the notifications and the layout data.'
          : 'The script runs inside this site with your rights there: it can read what the site shows, act as you and send it anywhere. It gets no launcher bridge.'}{' '}
        Paste only a script that you understand. The phone applies both when the pane loads again.
      </p>
    </>
  );
}

/** The grid of an Android widget pane (README R59), as in the phone's pane settings. */
function AppWidgetGridFields({ grid, onChange }: { grid: AppWidgetGrid; onChange: (grid: AppWidgetGrid) => void }) {
  const limits = APP_WIDGET_GRID_LIMITS;
  const blocked = (columns: number, rows: number) => resizeGrid(grid, columns, rows) === null;
  const resize = (columns: number, rows: number) => {
    const next = resizeGrid(grid, columns, rows);
    if (next !== null) {
      onChange(next);
    }
  };
  return (
    <>
      <Stepper label="Columns" tip="Columns of the grid. Fewer columns move the boxes that no longer fit. Less stays off when they find no room." value={grid.columns} min={blocked(grid.columns - 1, grid.rows) ? grid.columns : limits.columns[0]} max={limits.columns[1]} onChange={columns => resize(columns, grid.rows)} />
      <Stepper label="Rows" tip="All rows of the grid. More rows than one screen holds scroll on the phone." value={grid.rows} min={blocked(grid.columns, grid.rows - 1) ? grid.rows : limits.rows[0]} max={limits.rows[1]} onChange={rows => resize(grid.columns, rows)} />
      <Stepper label="Rows on one screen" tip="The cell height comes from this: the screen height holds this many rows." value={grid.screenRows} min={1} max={grid.rows} onChange={screenRows => onChange({ ...grid, screenRows })} />
      <Stepper label="Gap (dp)" tip="The space between two cells." value={grid.gap} min={limits.gap[0]} max={limits.gap[1]} step={2} onChange={gap => onChange({ ...grid, gap })} />
      <Stepper label="Margin (dp)" tip="The space between the grid and the edges of the pane." value={grid.margin} min={limits.margin[0]} max={limits.margin[1]} step={2} onChange={margin => onChange({ ...grid, margin })} />
      <Switch label="Widget padding" tip="Android's default space around each widget. Off: widgets fill their boxes. A box can override it." checked={grid.padding} onChange={padding => onChange({ ...grid, padding })} />
      <Stepper label="Corner radius (dp)" tip="The radius that clips each box. 0: square. A box can override it." value={grid.radius} min={limits.radius[0]} max={limits.radius[1]} step={4} onChange={radius => onChange({ ...grid, radius })} />
      <Segmented<BackgroundChoice>
        label="Background"
        value={backgroundChoice(grid.background)}
        options={[
          { value: 'none', text: 'None', tip: 'The wallpaper shows behind the widgets.' },
          { value: 'card', text: 'Card', tip: "The colour of the launcher's cards and menus. On a light wallpaper, a light card." },
          { value: 'color', text: 'Colour', tip: 'A colour of your choice, with its opacity.' },
        ]}
        onChange={choice => onChange(withBackgroundChoice(grid, choice))}
      />
      {grid.background !== undefined && grid.background !== 'card' && <PaneColorFields color={grid.background} tip="The colour behind the widgets." onChange={color => onChange(withBackground(grid, color))} />}
    </>
  );
}

/** A colour and its opacity: the background of an Android widget pane (README R73), the colours of a folder style (R85). */
export function PaneColorFields({ color, tip, onChange }: { color: PaneColor; tip: string; onChange: (color: PaneColor) => void }) {
  const { rgb, opacity } = colorParts(color);
  return (
    <>
      <label class="field-row" data-tip={tip}>
        <span class="field-label">Colour</span>
        <input type="color" class="field" value={rgb.toLowerCase()} onInput={event => onChange(paneColor(event.currentTarget.value, opacity))} />
      </label>
      <Stepper label="Opacity (%)" tip="0: the wallpaper shows fully. 100: none of it shows." value={opacity} min={0} max={100} step={5} onChange={next => onChange(paneColor(rgb, next))} />
    </>
  );
}
