import React, { useEffect, useState } from 'react';
import { Pressable, Share, StyleSheet, Text, TextInput } from 'react-native';
import Florb from '../../specs/NativeFlorb';
import { InvalidConfigError, parseConfig } from '../config';
import { seedConfig } from '../seed';
import { useApps, useConfigState, writeConfig } from '../store';
import { Button, HIT_SLOP, Row, Section, palette } from './controls';

/** A copy of LayoutCopies.kt (README R89). */
type Copy = { readonly id: string; readonly at: number; readonly reason: keyof typeof REASONS; readonly version: number };

const REASONS = {
  update: 'Before Florb was updated',
  server: 'Before a layout from the sync server',
  restore: 'Before a restore or a reset',
  gone: 'Before tiles of uninstalled apps left',
};
const SHOWN = 5;

const messageOf = (problem: unknown) => (problem instanceof Error ? problem.message : String(problem));

/** Settings > Backup (README R14, R89). It also works while the phone cannot read the stored layout. */
export function BackupSection() {
  const state = useConfigState();
  const apps = useApps();
  const [text, setText] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [copies, setCopies] = useState<ReadonlyArray<Copy>>([]);
  const [all, setAll] = useState(false);

  // Each change of the layout can come with a new copy.
  useEffect(() => {
    Florb.listLayoutCopies()
      .then(json => setCopies(JSON.parse(json) as Copy[]))
      .catch(problem => setMessage(`The earlier layouts did not load: ${messageOf(problem)}`));
  }, [state.generation]);

  const share = (layout: string) => Share.share({ message: layout }).catch(problem => setMessage(`Not shared: ${messageOf(problem)}`));

  const restore = async (json: string, done: string) => {
    try {
      const config = parseConfig(json);
      if (await writeConfig(() => config, 'restore')) {
        setText('');
        setMessage(`${done} The layout from before is under Earlier layouts.`);
      }
    } catch (problem) {
      if (!(problem instanceof InvalidConfigError)) {
        throw problem;
      }
      setMessage(`Not restored: ${problem.message}. Your layout did not change.`);
    }
  };

  const withCopy = (copy: Copy, use: (json: string) => unknown) => () => {
    Florb.readLayoutCopy(copy.id)
      .then(use)
      .catch(problem => setMessage(messageOf(problem)));
  };

  return (
    <>
      <Section
        title="Backup"
        hint="The backup is your whole layout as text: panes, grids, folders and settings. This phone keeps an earlier layout each time that an update, the sync server, a restore, a reset or the removal of uninstalled apps changes it."
      >
        <Button label="Share backup" onPress={() => share(Florb.readConfig().json)} />
        <TextInput style={styles.text} multiline placeholder="Paste a backup here" accessibilityLabel="Backup text" value={text} onChangeText={setText} autoCorrect={false} autoCapitalize="none" />
        <Button label="Restore this backup" onPress={() => restore(text, 'Backup restored.')} />
        <Button
          label="Reset to the starting layout"
          danger
          onPress={() => {
            if (apps.kind === 'ready' && apps.apps.length > 0) {
              restore(JSON.stringify(seedConfig(apps.apps)), 'Layout reset.');
            } else {
              setMessage('The apps did not load yet, and the starting layout needs them. Try again in a moment.');
            }
          }}
        />
        {copies.length > 0 && <Row label="Earlier layouts" detail="Restore first keeps the layout of now here too." />}
        {copies.slice(0, all ? copies.length : SHOWN).map(copy => {
          const date = new Date(copy.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
          return (
            <Row key={copy.id} label={date} detail={REASONS[copy.reason]}>
              <Action label="Share" name={`Share the layout of ${date}`} onPress={withCopy(copy, share)} />
              <Action label="Restore" name={`Restore the layout of ${date}`} onPress={withCopy(copy, json => restore(json, 'Earlier layout restored.'))} />
            </Row>
          );
        })}
        {!all && copies.length > SHOWN && <Button label={`Show all ${copies.length} earlier layouts`} onPress={() => setAll(true)} />}
      </Section>
      {message !== null && (
        <Pressable onPress={() => setMessage(null)} accessibilityLiveRegion="polite">
          <Text style={styles.message}>{message}</Text>
        </Pressable>
      )}
    </>
  );
}

function Action({ label, name, onPress }: { label: string; name: string; onPress: () => void }) {
  return (
    <Pressable style={({ pressed }) => [styles.action, pressed && styles.pressed]} onPress={onPress} hitSlop={HIT_SLOP} accessibilityRole="button" accessibilityLabel={name}>
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  text: { minHeight: 80, maxHeight: 160, margin: 12, padding: 10, borderRadius: 10, backgroundColor: palette.field, color: palette.text, fontSize: 12, textAlignVertical: 'top' },
  message: { textAlign: 'center', color: palette.accent, marginTop: 16, marginHorizontal: 24, fontSize: 15 },
  action: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  pressed: { backgroundColor: palette.pressed },
  actionText: { color: palette.accent, fontSize: 15, fontWeight: '600' },
});
