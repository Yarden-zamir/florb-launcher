import React, { useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { PANE_CODE_LIMIT, defaultAppHosts, httpsHost, hostMatches, isAndroidWidgetPane, isWidgetPane, launcherPaneKind, withCode, type AndroidWidgetPaneSpec, type PaneSpec, type SitePaneSpec, type WidgetPaneSpec } from '../config';
import { WIDGET_LIMITS, isWidgetHost } from '../../web/launcher/src/widget';
import { APP_WIDGET_GRID_LIMITS, backgroundChoice, resizeGrid, withBackground, withBackgroundChoice, type AppWidgetGrid, type BackgroundChoice } from '../appWidgetGrid';
import { colorParts, isPaneColor, paneColor, type PaneColor } from '../color';
import Florb from '../../specs/NativeFlorb';
import { Button, Choice, Section, Stepper, Toggle, palette } from './controls';

function hostsFromText(value: string): string[] {
  return value
    .split(',')
    .map(host => host.trim().toLowerCase())
    .filter(host => host !== '');
}

type EditorProps<P extends PaneSpec> = {
  pane: P;
  onSave: (pane: PaneSpec) => void;
  onDelete: (() => void) | null;
  onCancel: () => void;
};

/** Edits one pane: a widget, an Android widget pane, a website or a bundled launcher pane. */
export function PaneEditor({ pane, ...props }: EditorProps<PaneSpec>) {
  if (isWidgetPane(pane)) {
    return <WidgetPaneEditor pane={pane} {...props} />;
  }
  if (isAndroidWidgetPane(pane)) {
    return <AndroidWidgetPaneEditor pane={pane} {...props} />;
  }
  return <SitePaneEditor pane={pane} {...props} />;
}

/** An Android widget pane (README R44, R59): its name and its grid. The widgets themselves change on the pane. */
function AndroidWidgetPaneEditor({ pane, onSave, onDelete, onCancel }: EditorProps<AndroidWidgetPaneSpec>) {
  const [label, setLabel] = useState(pane.label);
  const [grid, setGrid] = useState<AppWidgetGrid>(pane.appWidgets);
  const [error, setError] = useState<string | null>(null);
  const limits = APP_WIDGET_GRID_LIMITS;

  const resize = (columns: number, rows: number) => {
    const next = resizeGrid(grid, columns, rows);
    if (next === null) {
      setError('The widgets do not fit in that grid. Make some smaller or remove some on the pane first.');
    } else {
      setError(null);
      setGrid(next);
    }
  };

  const save = () => {
    if (label.trim() === '') {
      setError('Give the pane a name.');
    } else {
      onSave({ ...pane, label: label.trim(), appWidgets: grid });
    }
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.heading}>Android widget pane</Text>
      <Field label="Name" value={label} onChange={setLabel} />
      <Section title="Grid" hint="The cell size comes from the pane size. More rows than one screen holds scroll.">
        <Stepper label="Columns" value={grid.columns} min={limits.columns[0]} max={limits.columns[1]} onChange={columns => resize(columns, grid.rows)} />
        <Stepper label="Rows" value={grid.rows} min={limits.rows[0]} max={limits.rows[1]} onChange={rows => resize(grid.columns, rows)} />
        <Stepper label="Rows on one screen" value={grid.screenRows} min={1} max={grid.rows} onChange={screenRows => setGrid({ ...grid, screenRows })} />
        <Stepper label="Gap between cells (dp)" value={grid.gap} min={limits.gap[0]} max={limits.gap[1]} step={2} onChange={gap => setGrid({ ...grid, gap })} />
        <Stepper label="Margin around the grid (dp)" value={grid.margin} min={limits.margin[0]} max={limits.margin[1]} step={2} onChange={margin => setGrid({ ...grid, margin })} />
      </Section>
      <Section title="Widgets" hint="Long-press a widget for its own padding and corners.">
        <Toggle label="Widget padding" detail="Android's default space around each widget. Off: widgets fill their cells." value={grid.padding} onChange={padding => setGrid({ ...grid, padding })} />
        <Stepper label="Corner radius (dp)" value={grid.radius} min={limits.radius[0]} max={limits.radius[1]} step={4} onChange={radius => setGrid({ ...grid, radius })} />
      </Section>
      <Section title="Background" hint="none: the wallpaper shows. card: the colour of the launcher's menus. color: a colour of your choice, with its opacity.">
        <Choice<BackgroundChoice> label="Pane background" options={['none', 'card', 'color']} labels={{ color: 'Colour' }} value={backgroundChoice(grid.background)} onChange={choice => setGrid(withBackgroundChoice(grid, choice))} />
        {grid.background !== undefined && grid.background !== 'card' && <PaneColorFields color={grid.background} onChange={color => setGrid(withBackground(grid, color))} />}
      </Section>
      <Text style={styles.hint}>
        Add a widget: long-press an empty cell of the pane. Long-press a widget to move it, resize it, add a widget to its stack, change its padding and corners, set it up again or remove it. Swipe a stack sideways for its next widget.
      </Text>
      {error !== null && <Text style={styles.error}>{error}</Text>}
      <View style={styles.buttons}>
        <Button label="Save" onPress={save} primary />
        <Button label="Cancel" onPress={onCancel} />
        {onDelete !== null && <Button label="Remove this pane" onPress={onDelete} danger />}
      </View>
    </ScrollView>
  );
}

/** A colour (`#RRGGBB`, applied once it is valid) and its opacity for the background of an Android widget pane (README R73). */
function PaneColorFields({ color, onChange }: { color: PaneColor; onChange: (color: PaneColor) => void }) {
  const { rgb, opacity } = colorParts(color);
  const [text, setText] = useState(rgb);
  const change = (next: string) => {
    setText(next);
    if (isPaneColor(`${next}ff`)) {
      onChange(paneColor(next, opacity));
    }
  };
  return (
    <>
      <View style={styles.colorRow}>
        <View style={[styles.swatch, { backgroundColor: color }]} />
        <TextInput style={[styles.input, styles.code, styles.colorInput]} value={text} onChangeText={change} autoCapitalize="none" autoCorrect={false} maxLength={7} accessibilityLabel="Colour as #RRGGBB" />
      </View>
      <Stepper label="Opacity (%)" value={opacity} min={0} max={100} step={5} onChange={next => onChange(paneColor(rgb, next))} />
    </>
  );
}

/** A widget pane (README R38): its name, its HTML and the hosts that it can load from. */
function WidgetPaneEditor({ pane, onSave, onDelete, onCancel }: EditorProps<WidgetPaneSpec>) {
  const [label, setLabel] = useState(pane.label);
  const [html, setHtml] = useState(pane.widget.html);
  const [hosts, setHosts] = useState(pane.widget.hosts.join(', '));
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    const list = hostsFromText(hosts);
    const bad = list.find(host => !isWidgetHost(host));
    if (label.trim() === '') {
      setError('Give the pane a name.');
    } else if (html.length > WIDGET_LIMITS.html) {
      setError(`The HTML can have at most ${WIDGET_LIMITS.html} characters.`);
    } else if (bad !== undefined) {
      setError(`${bad} is not a host name or *.domain.`);
    } else if (list.length > WIDGET_LIMITS.hosts) {
      setError(`A widget can list at most ${WIDGET_LIMITS.hosts} hosts.`);
    } else {
      onSave({ ...pane, label: label.trim(), widget: { html, hosts: list } });
    }
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.heading}>Widget pane</Text>
      <Field label="Name" value={label} onChange={setLabel} />
      <View style={styles.field}>
        <Text style={styles.label}>HTML</Text>
        <TextInput style={[styles.input, styles.code]} value={html} onChangeText={setHtml} multiline autoCapitalize="none" autoCorrect={false} />
        <Text style={styles.hint}>One page with its CSS and scripts inline. It gets no launcher bridge and none of your data.</Text>
      </View>
      <Field label="Hosts that it can load from" hint="Host names, comma separated. *.example.com covers every subdomain. Empty: no network." value={hosts} onChange={setHosts} />
      {error !== null && <Text style={styles.error}>{error}</Text>}
      <View style={styles.buttons}>
        <Button label="Save" onPress={save} primary />
        <Button label="Cancel" onPress={onCancel} />
        {onDelete !== null && <Button label="Remove this pane" onPress={onDelete} danger />}
      </View>
    </ScrollView>
  );
}

/**
 * A website: all fields; saving checks that the start address is https and on one of the app hosts. A bundled launcher
 * pane: its name, CSS and script only.
 */
function SitePaneEditor({ pane, onSave, onDelete, onCancel }: EditorProps<SitePaneSpec>) {
  const [label, setLabel] = useState(pane.label);
  const [url, setUrl] = useState(pane.url);
  const [appHosts, setAppHosts] = useState(pane.appHosts.join(', '));
  const [hostsEdited, setHostsEdited] = useState(pane.appHosts.length > 0);
  const [signInHosts, setSignInHosts] = useState(pane.signInHosts.join(', '));
  const [desktopMode, setDesktopMode] = useState(pane.desktopMode);
  const [launcher, setLauncher] = useState(pane.launcher);
  const [hiddenElements, setHiddenElements] = useState(pane.hiddenElements);
  const [css, setCss] = useState(pane.css ?? '');
  const [script, setScript] = useState(pane.script ?? '');
  const [error, setError] = useState<string | null>(null);
  const bundled = launcherPaneKind(pane) !== null;

  const save = () => {
    if (css.length > PANE_CODE_LIMIT || script.length > PANE_CODE_LIMIT) {
      setError(`The CSS and the script can each have at most ${PANE_CODE_LIMIT} characters.`);
      return;
    }
    if (bundled) {
      if (label.trim() === '') {
        setError('Give the pane a name.');
        return;
      }
      onSave(withCode({ ...pane, label: label.trim() }, css, script));
      return;
    }
    const host = httpsHost(url);
    const hosts = hostsFromText(appHosts);
    if (label.trim() === '') {
      setError('Give the pane a name.');
      return;
    }
    if (host === null) {
      setError('The address must start with https://');
      return;
    }
    // A start address outside the listed hosts would leave a blank pane: add the site's whole domain.
    const allHosts = hosts.some(pattern => hostMatches(host, pattern))
      ? hosts
      : [...new Set([...defaultAppHosts(host), ...hosts])];
    onSave(
      withCode(
        {
          ...pane,
          label: label.trim(),
          url: url.trim(),
          appHosts: allHosts,
          signInHosts: hostsFromText(signInHosts),
          desktopMode,
          hiddenElements,
          launcher,
        },
        css,
        script,
      ),
    );
  };

  const code = (
    <View style={styles.field}>
      <Text style={styles.label}>Own CSS</Text>
      <TextInput style={[styles.input, styles.code]} value={css} onChangeText={setCss} multiline autoCapitalize="none" autoCorrect={false} />
      <Text style={styles.hint}>Added at the start of every page of this pane's site. Takes effect when the pane loads again.</Text>
      <Text style={[styles.label, styles.codeLabel]}>Own script</Text>
      <TextInput style={[styles.input, styles.code]} value={script} onChangeText={setScript} multiline autoCapitalize="none" autoCorrect={false} />
      <Text style={styles.warning}>
        {bundled
          ? 'The script runs inside this launcher page with all its rights: your apps, your notifications and the layout data. Paste only a script that you understand.'
          : 'The script runs inside this site with all your rights there: it can read what the site shows, act as you, and send it anywhere. It gets no launcher bridge. Paste only a script that you understand. Anyone who can change your layout (the sync server) can change it.'}
      </Text>
    </View>
  );

  if (bundled) {
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.heading}>Launcher pane</Text>
        <Field label="Name" value={label} onChange={setLabel} />
        {code}
        {error !== null && <Text style={styles.error}>{error}</Text>}
        <View style={styles.buttons}>
          <Button label="Save" onPress={save} primary />
          <Button label="Cancel" onPress={onCancel} />
        </View>
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.heading}>Website pane</Text>
      <Field label="Name" value={label} onChange={setLabel} />
      <Field
        label="Address"
        value={url}
        onChange={value => {
          setUrl(value);
          // Until the person edits the hosts, they follow the address.
          const host = httpsHost(value);
          if (host !== null && !hostsEdited) {
            setAppHosts(defaultAppHosts(host).join(', '));
          }
        }}
        keyboard="url"
      />
      <Field
        label="Pages that open in this pane"
        hint="Host names, comma separated. *.example.com covers every subdomain. Other links open in the browser."
        value={appHosts}
        onChange={value => {
          setHostsEdited(true);
          setAppHosts(value);
        }}
      />
      <Field
        label="Sign-in pages"
        hint="These open in the pane with an address bar, so you can check the site before typing a password."
        value={signInHosts}
        onChange={setSignInHosts}
      />
      <View style={styles.switchRow}>
        <View style={styles.switchText}>
          <Text style={styles.label}>Desktop site</Text>
          <Text style={styles.hint}>Asks the site for its desktop layout.</Text>
        </View>
        <Switch value={desktopMode} onValueChange={setDesktopMode} />
      </View>
      <View style={styles.switchRow}>
        <View style={styles.switchText}>
          <Text style={styles.label}>This pane can act as a launcher</Text>
          <Text style={styles.hint}>
            Only for a site that you trust. Its start page then gets your list of installed apps with their names and icons, can open apps and
            their shortcuts, and can keep its own data in your layout, which syncs with the remote control. Other sites in the pane and frames
            inside it get nothing.
          </Text>
        </View>
        <Switch value={launcher} onValueChange={setLauncher} />
      </View>
      {code}
      {error !== null && <Text style={styles.error}>{error}</Text>}
      {onDelete !== null && (
        <View style={styles.hidden}>
          <Text style={styles.label}>Hidden parts</Text>
          <Text style={styles.hint}>Parts of the site you chose not to see. They stay hidden on every visit.</Text>
          <View style={styles.buttons}>
            <Button
              label="Hide parts of this pane…"
              onPress={() => {
                // Saves first, then opens the pane in picker mode on the launcher.
                save();
                Florb.pickElements(pane.id);
                BackHandler.exitApp();
              }}
            />
            {hiddenElements.map(selector => (
              <View key={selector} style={styles.hiddenRow}>
                <Text style={styles.selector} numberOfLines={2}>
                  {selector}
                </Text>
                <Text style={styles.showAgain} onPress={() => setHiddenElements(current => current.filter(item => item !== selector))}>
                  Show again
                </Text>
              </View>
            ))}
          </View>
        </View>
      )}
      <View style={styles.buttons}>
        <Button label="Save" onPress={save} primary />
        <Button label="Cancel" onPress={onCancel} />
        {onDelete !== null && <Button label="Remove this pane" onPress={onDelete} danger />}
      </View>
    </ScrollView>
  );
}

function Field({
  label,
  value,
  onChange,
  hint,
  keyboard,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  keyboard?: 'url';
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={styles.input}
        value={value}
        onChangeText={onChange}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType={keyboard === 'url' ? 'url' : 'default'}
      />
      {hint !== undefined && <Text style={styles.hint}>{hint}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: palette.background },
  content: { padding: 16, paddingBottom: 48 },
  heading: { fontSize: 22, fontWeight: '700', color: palette.text, marginBottom: 12 },
  field: { marginBottom: 16 },
  label: { fontSize: 15, color: palette.text, fontWeight: '500' },
  input: { backgroundColor: palette.card, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, fontSize: 16, color: palette.text, marginTop: 6, borderWidth: StyleSheet.hairlineWidth, borderColor: palette.border },
  hint: { fontSize: 13, color: palette.muted, marginTop: 4 },
  switchRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: palette.card, borderRadius: 12, padding: 14, marginBottom: 16 },
  switchText: { flex: 1 },
  error: { color: palette.danger, marginBottom: 12, fontSize: 14 },
  code: { fontFamily: 'monospace', fontSize: 13, minHeight: 96, maxHeight: 240, textAlignVertical: 'top' },
  colorRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  swatch: { width: 40, height: 40, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, borderColor: palette.border },
  colorInput: { flex: 1, minHeight: 0, marginTop: 0 },
  codeLabel: { marginTop: 12 },
  warning: { fontSize: 13, color: palette.danger, marginTop: 6 },
  buttons: { backgroundColor: palette.card, borderRadius: 16, overflow: 'hidden' },
  hidden: { marginBottom: 16 },
  hiddenRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border },
  selector: { flex: 1, fontSize: 12, color: palette.muted, fontFamily: 'monospace' },
  showAgain: { color: palette.accent, fontSize: 14, marginLeft: 12 },
});
