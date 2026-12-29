import React, { useMemo, useState } from 'react';
import Florb from '../../specs/NativeFlorb';
import { parseBackup, replaceLayout, useKeptLayout } from '../backup';
import { InvalidConfigError, parseConfig, type Config } from '../config';
import { seedConfig } from '../seed';
import type { AppsState } from '../store';
import { Button, Input, Section, type Notify } from './controls';

/** The layout in `json`, or null when this version cannot read it. */
function readable(json: string | undefined): Config | null {
  try {
    return json === undefined ? null : parseConfig(json);
  } catch (problem) {
    if (problem instanceof InvalidConfigError) {
      return null;
    }
    throw problem;
  }
}

/** Settings > Backup (README R14). It also works while the phone cannot read the stored layout. */
export function BackupSection({ apps, notify, onShare }: { apps: AppsState; notify: Notify; onShare: (text: string) => void }) {
  const [text, setText] = useState('');
  const kept = useKeptLayout();
  const keptConfig = useMemo(() => readable(kept?.json), [kept]);
  const keptName = kept === null ? '' : `the layout from before ${kept.before} (${new Date(kept.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })})`;

  const replace = async (next: Config, before: string, done: string): Promise<boolean> => {
    const stored = await replaceLayout(next, before);
    if (stored) {
      notify(`${done} The layout from before is under Backup.`);
    }
    return stored;
  };

  const restore = async () => {
    try {
      if (await replace(parseBackup(text), 'the restore', 'Backup restored.')) {
        setText('');
      }
    } catch (problem) {
      if (!(problem instanceof InvalidConfigError)) {
        throw problem;
      }
      notify(`Not restored: ${problem.message}. Your layout did not change.`);
    }
  };

  return (
    <Section
      title="Backup"
      hint="The backup is your whole layout as text: panes, grids, folders and settings. Restore and reset replace the layout; this phone keeps the one from before."
    >
      <Button label="Share backup" onPress={() => onShare(Florb.readConfig().json)} />
      <Input multiline placeholder="Paste a backup here" accessibilityLabel="Backup text" value={text} onChangeText={setText} />
      <Button label="Restore this backup" disabled={text.trim() === ''} onPress={restore} />
      {kept !== null &&
        (keptConfig !== null ? (
          <Button label={`Put back ${keptName}`} onPress={() => replace(keptConfig, 'you put the older one back', 'Older layout is back.')} />
        ) : (
          // This version cannot read it, so it can only leave the phone as text.
          <Button label={`Share ${keptName}`} onPress={() => onShare(kept.json)} />
        ))}
      <Button
        label="Reset to the starting layout"
        danger
        onPress={() => {
          if (apps.kind === 'ready') {
            replace(seedConfig(apps.apps), 'the reset', 'Layout reset.');
          } else {
            notify('The apps did not load yet, and the starting layout needs them. Try again in a moment.');
          }
        }}
      />
    </Section>
  );
}
