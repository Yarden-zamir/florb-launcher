import React, { useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, Text, View } from 'react-native';
import Florb from '../../specs/NativeFlorb';
import { WIDGET_LIMITS, isWidgetHost } from '../../web/launcher/src/widget';
import { APP_WIDGET_GRID_LIMITS, backgroundChoice, resizeGrid, withBackground, withBackgroundChoice, type AppWidgetGrid } from '../appWidgetGrid';
import { colorParts, isPaneColor, paneColor, type PaneColor } from '../color';
import { PANE_CODE_LIMIT, defaultAppHosts, hostMatches, httpsHost, isAndroidWidgetPane, isWidgetPane, launcherPaneKind, withCode, type PaneSpec, type SitePaneSpec } from '../config';
import { Button, Choice, Input, Row, RowAction, Section, Stepper, Toggle, palette } from './controls';

/** The pane as it is stored: trimmed, and with the hosts of its own address. */
export function finishedPane(pane: PaneSpec): PaneSpec {
  const label = pane.label.trim();
  if (isWidgetPane(pane) || isAndroidWidgetPane(pane)) {
    return { ...pane, label };
  }
  const url = pane.url.trim();
  const host = httpsHost(url);
  // A start address outside the listed hosts would leave a blank pane: add the site's whole domain.
  const covered = host === null || pane.appHosts.some(pattern => hostMatches(host, pattern));
  return { ...pane, label, url, appHosts: covered ? pane.appHosts : [...new Set([...defaultAppHosts(host), ...pane.appHosts])] };
}

/** Why the pane cannot be saved, or null. */
export function paneProblem(pane: PaneSpec): string | null {
  if (pane.label.trim() === '') {
    return 'Give the pane a name.';
  }
  if (isWidgetPane(pane)) {
    const { html, hosts } = pane.widget;
    const bad = hosts.find(host => !isWidgetHost(host));
    return html.length > WIDGET_LIMITS.html
      ? `The HTML can have at most ${WIDGET_LIMITS.html} characters.`
      : bad !== undefined
        ? `${bad} is not a host name or *.domain.`
        : hosts.length > WIDGET_LIMITS.hosts
          ? `A widget can list at most ${WIDGET_LIMITS.hosts} hosts.`
          : null;
  }
  if (isAndroidWidgetPane(pane)) {
    return null;
  }
  if ((pane.css ?? '').length > PANE_CODE_LIMIT || (pane.script ?? '').length > PANE_CODE_LIMIT) {
    return `The CSS and the script can each have at most ${PANE_CODE_LIMIT} characters.`;
  }
  return httpsHost(pane.url) === null ? 'The address must start with https:// and name a site.' : null;
}

/** Edits one pane. `pane` is the draft: nothing is stored before `onSave`, which answers true when the layout has the pane. */
export function PaneEditor({
  pane,
  isNew,
  onChange,
  onSave,
  onRemove,
  onCancel,
}: {
  pane: PaneSpec;
  isNew: boolean;
  onChange: (pane: PaneSpec) => void;
  onSave: (pane: PaneSpec) => Promise<boolean>;
  onRemove: () => void;
  onCancel: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const save = async (): Promise<boolean> => {
    const problem = paneProblem(pane);
    setError(problem);
    return problem === null && onSave(finishedPane(pane));
  };
  const bundled = launcherPaneKind(pane) !== null;
  const title = isWidgetPane(pane) ? 'Widget pane' : isAndroidWidgetPane(pane) ? 'Android widget pane' : bundled ? 'Launcher pane' : 'Website pane';

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.heading} accessibilityRole="header">
        {title}
      </Text>
      <Field label="Name" value={pane.label} onChange={label => onChange({ ...pane, label })} />
      {isWidgetPane(pane) ? (
        <>
          <Field
            label="HTML"
            code
            hint="One page with its CSS and scripts inline. It gets no launcher bridge and none of your data."
            value={pane.widget.html}
            onChange={html => onChange({ ...pane, widget: { ...pane.widget, html } })}
          />
          <HostsField
            label="Hosts that it can load from"
            hint="Host names, comma separated. *.example.com covers every subdomain. Empty: no network."
            hosts={pane.widget.hosts}
            onChange={hosts => onChange({ ...pane, widget: { ...pane.widget, hosts } })}
          />
        </>
      ) : isAndroidWidgetPane(pane) ? (
        <WidgetGridFields grid={pane.appWidgets} onChange={appWidgets => onChange({ ...pane, appWidgets })} />
      ) : (
        <>
          {!bundled && <SiteFields pane={pane} onChange={onChange} />}
          <Field
            label="Own CSS"
            code
            hint="Added at the start of every page of this pane's site. Takes effect when the pane loads again."
            value={pane.css ?? ''}
            onChange={css => onChange(withCode(pane, css, pane.script ?? ''))}
          />
          <Field
            label="Own script"
            code
            warning={
              bundled
                ? 'The script runs inside this launcher page with all its rights: your apps, your notifications and the layout data. Paste only a script that you understand.'
                : 'The script runs inside this site with all your rights there: it can read what the site shows, act as you, and send it anywhere. It gets no launcher bridge. Paste only a script that you understand. Anyone who can change your layout (the sync server) can change it.'
            }
            value={pane.script ?? ''}
            onChange={script => onChange(withCode(pane, pane.css ?? '', script))}
          />
          {!bundled && !isNew && (
            <Section title="Hidden parts" hint="Parts of the site that you chose not to see. They stay hidden on every visit.">
              {pane.hiddenElements.map(selector => (
                <Row key={selector} label={selector}>
                  <RowAction label="Show again" name={`Show ${selector} again`} onPress={() => onChange({ ...pane, hiddenElements: pane.hiddenElements.filter(item => item !== selector) })} />
                </Row>
              ))}
              {pane.at === null ? (
                <Row label="Put the pane on the map to hide parts of it" />
              ) : (
                <Button
                  label="Save and hide parts of this pane…"
                  onPress={async () => {
                    if (await save()) {
                      // The launcher shows the pane in picker mode.
                      Florb.pickElements(pane.id);
                      BackHandler.exitApp();
                    }
                  }}
                />
              )}
            </Section>
          )}
        </>
      )}
      {error !== null && (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}
      <View style={styles.buttons}>
        <Button label="Save" onPress={save} primary />
        <Button label="Cancel" onPress={onCancel} />
        {!isNew && !bundled && <Button label="Remove this pane" onPress={onRemove} danger />}
      </View>
    </ScrollView>
  );
}

function SiteFields({ pane, onChange }: { pane: SitePaneSpec; onChange: (pane: SitePaneSpec) => void }) {
  const hostsFor = (url: string) => {
    const host = httpsHost(url);
    return host === null ? [] : defaultAppHosts(host);
  };
  return (
    <>
      <Field
        label="Address"
        keyboardType="url"
        value={pane.url}
        onChange={url => {
          // Until the person edits the hosts, they follow the address.
          const follows = pane.appHosts.join() === hostsFor(pane.url).join();
          onChange({ ...pane, url, appHosts: follows ? hostsFor(url) : pane.appHosts });
        }}
      />
      <HostsField
        label="Pages that open in this pane"
        hint="Host names, comma separated. *.example.com covers every subdomain. Other links open in the browser."
        hosts={pane.appHosts}
        onChange={appHosts => onChange({ ...pane, appHosts })}
      />
      <HostsField
        label="Sign-in pages"
        hint="These open in the pane with an address bar, so you can check the site before typing a password."
        hosts={pane.signInHosts}
        onChange={signInHosts => onChange({ ...pane, signInHosts })}
      />
      <Section title="Site">
        <Toggle label="Desktop site" detail="Asks the site for its desktop layout." value={pane.desktopMode} onChange={desktopMode => onChange({ ...pane, desktopMode })} />
        <Toggle
          label="This pane can act as a launcher"
          detail="Only for a site that you trust. Its start page then gets your list of installed apps with their names and icons, can open apps and their shortcuts, and can keep its own data in your layout, which syncs with the remote control. Other sites in the pane and frames inside it get nothing."
          value={pane.launcher}
          onChange={launcher => onChange({ ...pane, launcher })}
        />
      </Section>
    </>
  );
}

/** The grid of an Android widget pane (README R44, R59). The widgets themselves change on the pane. */
function WidgetGridFields({ grid, onChange }: { grid: AppWidgetGrid; onChange: (grid: AppWidgetGrid) => void }) {
  const [full, setFull] = useState(false);
  const limits = APP_WIDGET_GRID_LIMITS;
  const resize = (columns: number, rows: number) => {
    const next = resizeGrid(grid, columns, rows);
    setFull(next === null);
    if (next !== null) {
      onChange(next);
    }
  };
  return (
    <>
      <Section title="Grid" hint="The cell size comes from the pane size. More rows than one screen holds scroll.">
        <Stepper label="Columns" value={grid.columns} min={limits.columns[0]} max={limits.columns[1]} onChange={columns => resize(columns, grid.rows)} />
        <Stepper label="Rows" value={grid.rows} min={limits.rows[0]} max={limits.rows[1]} onChange={rows => resize(grid.columns, rows)} />
        {full && (
          <Text style={[styles.error, styles.inCard]} accessibilityLiveRegion="polite">
            The widgets do not fit in that grid. Make some smaller or remove some on the pane first.
          </Text>
        )}
        <Stepper label="Rows on one screen" value={grid.screenRows} min={1} max={grid.rows} onChange={screenRows => onChange({ ...grid, screenRows })} />
        <Stepper label="Gap between cells (dp)" value={grid.gap} min={limits.gap[0]} max={limits.gap[1]} step={2} onChange={gap => onChange({ ...grid, gap })} />
        <Stepper label="Margin around the grid (dp)" value={grid.margin} min={limits.margin[0]} max={limits.margin[1]} step={2} onChange={margin => onChange({ ...grid, margin })} />
      </Section>
      <Section title="Widgets" hint="Long-press a widget on the pane for its own padding and corners.">
        <Toggle label="Widget padding" detail="Android's default space around each widget. Off: widgets fill their cells." value={grid.padding} onChange={padding => onChange({ ...grid, padding })} />
        <Stepper label="Corner radius (dp)" value={grid.radius} min={limits.radius[0]} max={limits.radius[1]} step={4} onChange={radius => onChange({ ...grid, radius })} />
      </Section>
      <Section title="Background" hint="None: the wallpaper shows. Card: the colour of the launcher's menus. Colour: a colour of your choice, with its opacity.">
        <Choice label="Pane background" options={['none', 'card', 'color']} labels={{ none: 'None', card: 'Card', color: 'Colour' }} value={backgroundChoice(grid.background)} onChange={choice => onChange(withBackgroundChoice(grid, choice))} />
        {grid.background !== undefined && grid.background !== 'card' && <PaneColorFields color={grid.background} onChange={color => onChange(withBackground(grid, color))} />}
      </Section>
      <Text style={[styles.hint, styles.after]}>
        Add a widget: long-press an empty cell of the pane. Long-press a widget to move it, resize it, add a widget to its stack, change its padding and corners, set it up again or remove it. Swipe a stack sideways for its next widget.
      </Text>
    </>
  );
}

/** A colour (`#RRGGBB`, applied once it is valid) and its opacity for the background of an Android widget pane (README R73). */
function PaneColorFields({ color, onChange }: { color: PaneColor; onChange: (color: PaneColor) => void }) {
  const { rgb, opacity } = colorParts(color);
  const [text, setText] = useState(rgb);
  const valid = isPaneColor(`${text}ff`);
  return (
    <>
      <View style={styles.colorRow}>
        <View style={[styles.swatch, { backgroundColor: color }]} />
        <Input
          style={styles.colorInput}
          value={text}
          onChangeText={next => {
            setText(next);
            if (isPaneColor(`${next}ff`)) {
              onChange(paneColor(next, opacity));
            }
          }}
          maxLength={7}
          accessibilityLabel="Colour as #RRGGBB"
        />
      </View>
      {!valid && <Text style={[styles.error, styles.inCard]}>Use #RRGGBB, for example #1a2b3c. Until then {rgb} stays.</Text>}
      <Stepper label="Opacity (%)" value={opacity} min={0} max={100} step={5} onChange={next => onChange(paneColor(rgb, next))} />
    </>
  );
}

function hostsFromText(value: string): string[] {
  return value
    .split(',')
    .map(host => host.trim().toLowerCase())
    .filter(host => host !== '')
    .map(host => httpsHost(host) ?? host);
}

/** A list of hosts as text. A pasted https address counts as its host. */
function HostsField({ hosts, onChange, ...field }: { label: string; hint: string; hosts: ReadonlyArray<string>; onChange: (hosts: string[]) => void }) {
  // The text as the person types it, with a comma at the end for example, while it says the same as `hosts`.
  const [text, setText] = useState('');
  return (
    <Field
      {...field}
      value={hostsFromText(text).join() === hosts.join() ? text : hosts.join(', ')}
      onChange={next => {
        setText(next);
        onChange(hostsFromText(next));
      }}
    />
  );
}

function Field({
  label,
  value,
  onChange,
  hint,
  warning,
  code = false,
  keyboardType,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  warning?: string;
  code?: boolean;
  keyboardType?: 'url';
}) {
  return (
    <View style={styles.after}>
      <Text style={styles.label}>{label}</Text>
      <Input style={[styles.input, code && styles.code]} value={value} onChangeText={onChange} multiline={code} keyboardType={keyboardType} accessibilityLabel={label} accessibilityHint={hint} />
      {hint !== undefined && <Text style={styles.hint}>{hint}</Text>}
      {warning !== undefined && <Text style={[styles.hint, styles.warning]}>{warning}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: palette.background },
  content: { paddingVertical: 16, paddingBottom: 48 },
  heading: { fontSize: 22, fontWeight: '700', color: palette.text, marginBottom: 12, marginHorizontal: 16 },
  label: { fontSize: 15, color: palette.text, fontWeight: '500', marginHorizontal: 16 },
  input: { backgroundColor: palette.card, marginTop: 6, marginBottom: 0, borderWidth: StyleSheet.hairlineWidth, borderColor: palette.border },
  code: { fontFamily: 'monospace' },
  hint: { fontSize: 13, color: palette.muted, marginTop: 4, marginHorizontal: 16 },
  warning: { color: palette.danger },
  after: { marginBottom: 16 },
  error: { color: palette.danger, marginTop: 16, marginHorizontal: 16, fontSize: 14 },
  inCard: { marginTop: 8, marginBottom: 8 },
  colorRow: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16 },
  swatch: { width: 40, height: 40, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, borderColor: palette.border },
  colorInput: { flex: 1, fontFamily: 'monospace' },
  buttons: { backgroundColor: palette.card, borderRadius: 16, overflow: 'hidden', marginTop: 16, marginHorizontal: 16 },
});
