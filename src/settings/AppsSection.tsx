import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { LauncherApp } from '../apps';
import type { Settings } from '../config';
import { appList } from '../iconPack';
import { refreshApps, updateSettings, type AppsState } from '../store';
import { Button, HIT_SLOP, Input, Row, Section, palette } from './controls';

/** Rows without a search, and with one. The screen has no list that recycles its rows. */
const SHOWN = 12;
const FOUND = 60;

function rename(app: LauncherApp, name: string): void {
  const label = name.trim();
  updateSettings(({ appLabels: { [app.packageName]: _old, ...others } }) => ({
    appLabels: label === '' || label === app.label ? others : { ...others, [app.packageName]: label },
  }));
}

function setHidden({ packageName }: LauncherApp, hidden: boolean): void {
  updateSettings(({ hiddenApps }) => {
    const others = hiddenApps.filter(name => name !== packageName);
    return { hiddenApps: hidden ? [...others, packageName] : others };
  });
}

/** Settings > Apps: hide and rename apps, and share the app list (README R8, R18). */
export function AppsSection({ settings, state, onShare }: { settings: Settings; state: AppsState; onShare: (text: string) => void }) {
  const [filter, setFilter] = useState('');
  const apps = state.kind === 'ready' ? state.apps : [];
  const needle = filter.trim().toLocaleLowerCase();
  const matches = apps.filter(app => [app.label, settings.appLabels[app.packageName] ?? ''].some(name => name.toLocaleLowerCase().includes(needle)));
  const shown = matches.slice(0, needle === '' ? SHOWN : FOUND);
  const more = matches.length - shown.length;
  return (
    <Section title="Apps" hint="Hide an app from the app list, or give it another name. Searching still finds hidden apps. Share app list sends the name and package name of every app, for example to make an icon pack.">
      {state.kind === 'loading' && <Row label="Loading the apps…" />}
      {state.kind === 'error' && (
        <>
          <Row label="The apps did not load" detail={state.message} />
          <Button label="Try again" onPress={refreshApps} />
        </>
      )}
      {state.kind === 'ready' && (
        <>
          <Button label="Share app list" onPress={() => onShare(JSON.stringify(appList(apps), null, 2))} />
          <Input placeholder="Find an app" accessibilityLabel="Find an app" value={filter} onChangeText={setFilter} />
          {shown.map(app => (
            <AppRow key={app.packageName} app={app} customLabel={settings.appLabels[app.packageName] ?? ''} hidden={settings.hiddenApps.includes(app.packageName)} />
          ))}
          {matches.length === 0 && <Row label={`No app has "${filter.trim()}" in its name`} />}
          {more > 0 && <Row label={needle === '' ? `Type to find the other ${more} apps` : `${more} more apps match. Type more of the name.`} />}
        </>
      )}
    </Section>
  );
}

function AppRow({ app, customLabel, hidden }: { app: LauncherApp; customLabel: string; hidden: boolean }) {
  /** The name while the person types it; else the stored one shows. */
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <View style={styles.row}>
      <View style={styles.names}>
        <Input
          style={styles.name}
          value={draft ?? customLabel}
          placeholder={app.label}
          accessibilityLabel={`Name of ${app.label}`}
          onChangeText={setDraft}
          onEndEditing={() => {
            if (draft !== null && draft.trim() !== customLabel) {
              rename(app, draft);
            }
            setDraft(null);
          }}
        />
        {customLabel !== '' && <Text style={styles.original}>{app.label}</Text>}
      </View>
      <Pressable
        style={({ pressed }) => [styles.chip, hidden && styles.chipOff, pressed && styles.pressed]}
        onPress={() => setHidden(app, !hidden)}
        hitSlop={HIT_SLOP}
        accessibilityRole="switch"
        accessibilityLabel={`Show ${app.label} in the app list`}
        accessibilityState={{ checked: !hidden }}
      >
        <Text style={[styles.chipText, hidden && styles.chipTextOff]}>{hidden ? 'Hidden' : 'Shown'}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border },
  names: { flex: 1 },
  name: { marginHorizontal: 0, marginVertical: 0, paddingHorizontal: 0, fontSize: 16, backgroundColor: 'transparent' },
  original: { fontSize: 12, color: palette.muted, marginBottom: 6 },
  chip: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 18, backgroundColor: palette.field },
  chipOff: { backgroundColor: palette.text },
  pressed: { opacity: 0.6 },
  chipText: { fontSize: 13, color: palette.text },
  chipTextOff: { color: palette.onAccent },
});
