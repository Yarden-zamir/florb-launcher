import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Keyboard, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Florb from '../../specs/NativeFlorb';
import { PAGE_DOTS_HOLD_MS, isAndroidWidgetPane, type Config, type PaneSpec } from '../config';
import { putPane, putPaneBack, removePane, withPaneEdit } from '../panes';
import { refreshApps, updateConfig, updateSettings, useApps, type AppsState, type ConfigState } from '../store';
import { Menu, type MenuRequest } from '../ui/Menu';
import { messageOf } from '../util';
import { AppsSection } from './AppsSection';
import { BackupSection } from './BackupSection';
import { BundleSection } from './BundleSection';
import { Button, Row, Section, Stepper, Toggle, palette, useBack, type Notify } from './controls';
import { HomeSection } from './HomeSection';
import { IconSettings } from './IconSettings';
import { PaneEditor } from './PaneEditor';
import { PanesSection, describe } from './PanesSection';
import { RemoteSection } from './RemoteSection';

/** `opened`: the pane as the editor opened it. */
type Editing = { readonly opened: PaneSpec; readonly pane: PaneSpec; readonly isNew: boolean; readonly changed: boolean };

/** The launcher settings. Every change saves at once, and the launcher panes follow it live. */
export function SettingsScreen({ state }: { state: ConfigState }) {
  const insets = useSafeAreaInsets();
  const apps = useApps();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [held, setHeld] = useState(false);
  const [notice, setNotice] = useState<{ readonly text: string; readonly undo?: () => void } | null>(null);
  const notify = useCallback<Notify>((text, undo) => setNotice({ text, undo }), []);

  const closeEditor = () => {
    if (editing?.changed) {
      notify(`${editing.pane.label.trim() || 'The pane'}: changes not saved.`, () => setEditing(editing));
    }
    setEditing(null);
  };
  useBack(menu !== null ? () => setMenu(null) : editing !== null ? closeEditor : null);

  // Android's Back hides the keyboard but keeps the focus, so a field that saves at the end of the edit would not save.
  useEffect(() => {
    const subscription = Keyboard.addListener('keyboardDidHide', Keyboard.dismiss);
    return () => subscription.remove();
  }, []);

  const share = (message: string) => {
    Share.share({ message }).catch(problem => notify(`Not shared: ${messageOf(problem)}`));
  };

  const remove = async (pane: PaneSpec) => {
    let before: Config | null = null;
    const removed = await updateConfig(current => {
      before = current;
      return removePane(current, pane.id);
    });
    if (removed && before !== null) {
      const old: Config = before;
      setEditing(null);
      notify(`Removed ${describe(pane)}.`, () => updateConfig(current => putPaneBack(current, old, pane.id)));
    }
  };

  /** Undo cannot bring back Android widgets (README, Known limits), so only their panes ask first. */
  const askToRemove = (pane: PaneSpec) => {
    if (!isAndroidWidgetPane(pane) || pane.appWidgets.items.length === 0) {
      remove(pane);
      return;
    }
    Alert.alert(`Remove ${describe(pane)}?`, 'Android frees its widgets with it. Undo brings back the pane and its boxes, but you add and set up each widget again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => remove(pane) },
    ]);
  };

  const bar = notice !== null && (
    <View style={[styles.notice, { marginBottom: insets.bottom + 12 }]} accessibilityLiveRegion="polite">
      <Text style={styles.noticeText}>{notice.text}</Text>
      {notice.undo !== undefined && (
        <Pressable
          style={styles.noticeAction}
          accessibilityRole="button"
          onPress={() => {
            setNotice(null);
            notice.undo?.();
          }}
        >
          <Text style={styles.noticeUndo}>Undo</Text>
        </Pressable>
      )}
      <Pressable style={styles.noticeAction} accessibilityRole="button" accessibilityLabel="Close the message" onPress={() => setNotice(null)}>
        <Text style={styles.noticeText}>✕</Text>
      </Pressable>
    </View>
  );

  if (editing !== null) {
    return (
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <PaneEditor
          key={editing.pane.id}
          pane={editing.pane}
          isNew={editing.isNew}
          onChange={pane => setEditing({ ...editing, pane, changed: true })}
          onCancel={closeEditor}
          onRemove={() => askToRemove(editing.pane)}
          onSave={async pane => {
            // The sync can have moved the pane while the editor was open.
            let at = pane.at;
            const stored = await updateConfig(current => {
              const now = current.panes.find(each => each.id === pane.id);
              const saved = now === undefined ? pane : withPaneEdit(now, editing.opened, pane);
              at = saved.at;
              return putPane(current, saved);
            });
            if (stored) {
              setEditing(null);
              if (at !== null) {
                Florb.showPage(at.x, at.y);
              }
            }
            return stored;
          }}
        />
        {bar}
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.scroll}
        scrollEnabled={!held}
        contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 40 }}
        keyboardShouldPersistTaps="handled"
        importantForAccessibility={menu === null ? 'auto' : 'no-hide-descendants'}
      >
        <Text style={styles.heading} accessibilityRole="header">
          Florb Launcher
        </Text>
        <HomeSection notify={notify} />
        {state.kind === 'ready' ? (
          <>
            <PanesSection
              config={state.config}
              onMenu={setMenu}
              onHold={setHeld}
              onRemove={askToRemove}
              onEdit={(pane, isNew) => {
                setNotice(null);
                setEditing({ opened: pane, pane, isNew, changed: false });
              }}
            />
            <LayoutSettings config={state.config} apps={apps} notify={notify} share={share} />
          </>
        ) : (
          <NoLayout state={state} apps={apps} />
        )}
        <RemoteSection />
        {state.kind === 'ready' && <BundleSection address={state.config.settings.launcherBundle} />}
        <BackupSection generation={state.generation} apps={apps} notify={notify} />
      </ScrollView>
      {bar}
      {/* A solid strip under the status bar, so the clock never sits on top of scrolled text. */}
      <View style={[styles.statusStrip, { height: insets.top }]} />
      {menu !== null && <Menu request={menu} onClose={() => setMenu(null)} />}
    </View>
  );
}

/** No layout that this version can read: the sync and the backup below are the ways out (README R67). */
function NoLayout({ state, apps }: { state: Exclude<ConfigState, { kind: 'ready' }>; apps: AppsState }) {
  if (state.kind === 'broken') {
    return (
      <Section title="Layout">
        <Row label="Florb cannot read the launcher layout" detail={`${state.message}. Update Florb, restore an earlier layout or a backup, take the layout of your sync server, or reset the layout. Share backup saves the stored text as a file.`} />
      </Section>
    );
  }
  return (
    <Section title="Layout">
      {apps.kind === 'error' ? (
        <>
          <Row label="The starting layout needs your apps, and they did not load" detail={apps.message} />
          <Button label="Try again" onPress={refreshApps} />
        </>
      ) : (
        <Row label="Making the starting layout…" />
      )}
    </Section>
  );
}

function LayoutSettings({ config: { settings }, apps, notify, share }: { config: Config; apps: AppsState; notify: Notify; share: (text: string) => void }) {
  return (
    <>
      <Section title="Page dots">
        <Toggle
          label="Show page dots"
          detail="A small map of the panes at the bottom of every pane. Tap a dot to go there. Hold the dots to grow them into a map, slide to a pane and lift."
          value={settings.pageDots.shown}
          onChange={shown => updateSettings(({ pageDots }) => ({ pageDots: { ...pageDots, shown } }))}
        />
        {settings.pageDots.shown && (
          <Stepper
            label="Hold before the map grows (ms)"
            value={settings.pageDots.holdMs}
            min={PAGE_DOTS_HOLD_MS[0]}
            max={PAGE_DOTS_HOLD_MS[1]}
            step={100}
            onChange={holdMs => updateSettings(({ pageDots }) => ({ pageDots: { ...pageDots, holdMs } }))}
          />
        )}
      </Section>

      <Section title="Search" hint="Sources and their order, what contacts show, the web search engine, recent results, the apps for calls, messages, email and maps, hidden apps, and swipe actions.">
        <Button label="Search settings…" onPress={() => Florb.openSearchSettings()} />
      </Section>

      <Section title="Gestures">
        <Row
          label="Gestures and actions"
          detail="Long-press an empty area of an app grid, then Gestures: taps, swipes where no pane is, and Home. Long-press an app or a folder, then Gestures, for its own taps and swipes. On a website pane, a pull down refreshes the page."
        />
        <Row label="App grid and app list settings" detail="Long-press an empty area of an app grid, then Grid settings. Long-press an empty area of the app list, then App list settings." />
        <Row
          label="Florb actions for other apps"
          detail="Gesture apps like FNG and other launchers can open search, a pane, a mini pane, a folder and more: with a florb:// link, a “Florb: …” activity, or a Florb shortcut."
        />
        <Button label="Florb actions…" onPress={() => Florb.openFlorbActions()} />
      </Section>

      <IconSettings settings={settings} appCount={apps.kind === 'ready' ? apps.apps.length : 0} notify={notify} />
      <AppsSection settings={settings} state={apps} onShare={share} />
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: palette.background },
  scroll: { flex: 1 },
  statusStrip: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: palette.background },
  heading: { fontSize: 30, fontWeight: '800', color: palette.text, paddingHorizontal: 20 },
  notice: { flexDirection: 'row', alignItems: 'center', marginTop: 8, marginHorizontal: 12, paddingLeft: 16, borderRadius: 14, backgroundColor: palette.text },
  noticeText: { flexShrink: 1, flexGrow: 1, color: palette.onAccent, fontSize: 14, paddingVertical: 12 },
  noticeAction: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  noticeUndo: { color: '#a9bdff', fontSize: 15, fontWeight: '600' },
});
