import React, { useEffect, useState } from 'react';
import Florb from '../../specs/NativeFlorb';
import { focusOf } from '../../web/launcher/src/focus';
import { parseLauncherData } from '../../web/launcher/src/model';
import { LAUNCHER_ORIGIN } from '../../web/launcher/src/protocol';
import { InvalidConfigError, parseConfig, type Config } from '../config';
import { seedConfig } from '../seed';
import { writeConfig, type AppsState } from '../store';
import { messageOf } from '../util';
import { Button, Input, Row, RowAction, Section, type Notify } from './controls';

/** A copy of LayoutCopies.kt (README R89). */
type Copy = { readonly id: string; readonly at: number; readonly reason: keyof typeof REASONS };

const REASONS = {
  update: 'Before Florb was updated',
  server: 'Before a layout from the sync server',
  restore: 'Before a restore or a reset',
  gone: 'Before tiles of uninstalled apps left',
};
const SHOWN = 5;

/** Checks a pasted backup, also the grids in it. Throws `InvalidConfigError` with the reason. */
function parseBackup(text: string): Config {
  const config = parseConfig(text);
  const data = config.appData[LAUNCHER_ORIGIN] ?? {};
  try {
    parseLauncherData(data);
    focusOf(data);
  } catch (problem) {
    throw new InvalidConfigError(`The grids in it cannot be read: ${messageOf(problem)}`);
  }
  return config;
}

/**
 * Settings > Backup (README R14, R89). It also works while the phone cannot read the stored layout. `generation`: each
 * change of the layout can come with a new copy.
 */
export function BackupSection({ generation, apps, notify, onShare }: { generation: number; apps: AppsState; notify: Notify; onShare: (text: string) => void }) {
  const [text, setText] = useState('');
  const [copies, setCopies] = useState<ReadonlyArray<Copy>>([]);
  const [all, setAll] = useState(false);

  useEffect(() => {
    Florb.listLayoutCopies()
      .then(json => setCopies(JSON.parse(json) as Copy[]))
      .catch(problem => notify(`The earlier layouts did not load: ${messageOf(problem)}`));
  }, [generation, notify]);

  /** Replaces the layout; the phone first copies the one of now. Answers whether it did. */
  const replace = async (read: () => Config | Promise<Config>, done: string): Promise<boolean> => {
    try {
      const next = await read();
      const stored = await writeConfig(() => next, 'restore');
      if (stored) {
        notify(`${done} The layout from before is under Earlier layouts.`);
      }
      return stored;
    } catch (problem) {
      notify(`Not restored: ${messageOf(problem)}. Your layout did not change.`);
      return false;
    }
  };

  return (
    <Section
      title="Backup"
      hint="The backup is your whole layout as text: panes, grids, folders and settings. This phone keeps an earlier layout each time that an update, the sync server, a restore, a reset or the removal of uninstalled apps changes it."
    >
      <Button label="Share backup" onPress={() => onShare(Florb.readConfig().json)} />
      <Input multiline placeholder="Paste a backup here" accessibilityLabel="Backup text" value={text} onChangeText={setText} />
      <Button label="Restore this backup" disabled={text.trim() === ''} onPress={async () => (await replace(() => parseBackup(text), 'Backup restored.')) && setText('')} />
      <Button
        label="Reset to the starting layout"
        danger
        onPress={() => {
          if (apps.kind === 'ready' && apps.apps.length > 0) {
            replace(() => seedConfig(apps.apps), 'Layout reset.');
          } else {
            notify('The apps did not load yet, and the starting layout needs them. Try again in a moment.');
          }
        }}
      />
      {copies.length > 0 && <Row label="Earlier layouts" detail="Restore first keeps the layout of now here too." />}
      {copies.slice(0, all ? copies.length : SHOWN).map(({ id, at, reason }) => {
        const date = new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
        return (
          <Row key={id} label={date} detail={REASONS[reason]}>
            <RowAction label="Share" name={`Share the layout of ${date}`} onPress={() => Florb.readLayoutCopy(id).then(onShare, problem => notify(`Not shared: ${messageOf(problem)}`))} />
            <RowAction label="Restore" name={`Restore the layout of ${date}`} onPress={() => replace(async () => parseConfig(await Florb.readLayoutCopy(id)), 'Earlier layout restored.')} />
          </Row>
        );
      })}
      {!all && copies.length > SHOWN && <Button label={`Show all ${copies.length} earlier layouts`} onPress={() => setAll(true)} />}
    </Section>
  );
}
