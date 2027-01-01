import React, { useCallback, useEffect, useState } from 'react';
import { Alert } from 'react-native';
import Florb from '../../specs/NativeFlorb';
import { httpsHost, type FlorbPackId, type IconPackId, type Settings } from '../config';
import { downloadText } from '../download';
import { InvalidIconPackError, PACK_LIMITS, isDrawnPack, parseIconPack } from '../iconPack';
import { listIconPacks, reloadIcons, useIcons, type IconsState, type PackInfo } from '../icons';
import { updateSettings } from '../store';
import { messageOf } from '../util';
import { Button, Input, Row, RowAction, Section, type Notify } from './controls';

/** A pack that Florb stores, so the person can remove it. */
const isStoredPack = (id: IconPackId): id is FlorbPackId => id.startsWith('florb:') && !isDrawnPack(id);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** `record` without the entries that `drop` picks. */
function without<T>(record: Readonly<Record<string, T>>, drop: (key: string, value: T) => boolean): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([key, value]) => !drop(key, value)));
}

/** Imports pack JSON, or the pack at an https address. Answers what it imported, in words. */
async function importPack(input: string): Promise<string> {
  if (input === '') {
    throw new InvalidIconPackError('paste the JSON of a pack or its https address first');
  }
  const address = httpsHost(input) === null ? null : input;
  const json = address === null ? input : await downloadText(address, PACK_LIMITS.json, 'application/json');
  const pack = parseIconPack(json);
  await Florb.saveIconPack(json);
  const id: FlorbPackId = `florb:${pack.id}`;
  await updateSettings(({ iconPackSources }) => {
    // A pack from an address keeps its address, so the sync server and a restore can download it again.
    const others = without(iconPackSources, key => key === id);
    return { iconPack: id, iconPackSources: address === null ? others : { ...others, [id]: address } };
  });
  reloadIcons();
  return `Imported "${pack.name}" ${pack.version}: ${plural(Object.keys(pack.icons).length, 'app icon')}.`;
}

function describeIcons(wanted: IconPackId | null, icons: IconsState, appCount: number): string {
  if (wanted === null) {
    return 'Apps show their own icons.';
  }
  if (icons.loading) {
    return 'Drawing icons…';
  }
  if (icons.error !== null) {
    return `The pack did not load: ${icons.error}`;
  }
  if (icons.pack === null || icons.pack.id !== wanted) {
    return 'Not in use now, for example because a focus mode has its own icon pack.';
  }
  if (isDrawnPack(wanted)) {
    return `Florb drew ${plural(Object.keys(icons.pack.fallback).length, 'icon')} from the apps' own icons.`;
  }
  const fallbacks = Object.keys(icons.pack.fallback).length;
  return `${Object.keys(icons.pack.icons).length} of ${plural(appCount, 'app')} have an icon in this pack${fallbacks > 0 ? `, ${fallbacks} use its fallback` : ''}.`;
}

/** Settings > Icons: pick, import and remove icon packs. */
export function IconSettings({ settings, appCount, notify }: { settings: Settings; appCount: number; notify: Notify }) {
  const icons = useIcons();
  const [packs, setPacks] = useState<PackInfo[] | string | null>(null);
  const [input, setInput] = useState('');
  const [importing, setImporting] = useState(false);
  const { iconPack, iconOverrides, iconPackSources } = settings;

  const refresh = useCallback(() => {
    listIconPacks().then(setPacks, problem => setPacks(messageOf(problem)));
  }, []);
  // Again when the addresses change or new icons are drawn: a pack from the sync server came or went.
  const sources = JSON.stringify(iconPackSources);
  useEffect(refresh, [refresh, sources, icons.pack]);

  const runImport = async () => {
    setImporting(true);
    try {
      notify(await importPack(input.trim()));
      setInput('');
      refresh();
    } catch (problem) {
      notify(`Not imported: ${messageOf(problem)}`);
    } finally {
      setImporting(false);
    }
  };

  const removePack = async (pack: PackInfo) => {
    try {
      await Florb.removeIconPack(pack.id);
      await updateSettings(current => ({
        iconPack: current.iconPack === pack.id ? null : current.iconPack,
        iconOverrides: without(current.iconOverrides, (_app, override) => override.kind === 'pack' && override.pack === pack.id),
        iconPackSources: without(current.iconPackSources, id => id === pack.id),
      }));
      refresh();
      notify(`Removed "${pack.name}".`);
    } catch (problem) {
      notify(`Not removed: ${messageOf(problem)}`);
    }
  };

  // The phone deletes the pack file, so there is no Undo: ask first, and say how to get the pack back.
  const askToRemove = (pack: PackInfo & { id: FlorbPackId }) => {
    const address = iconPackSources[pack.id];
    Alert.alert(`Remove "${pack.name}"?`, `The icons that you picked from it go too. ${address === undefined ? 'You pasted this pack, so you need its JSON to import it again.' : `Import it again from ${address}`}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => removePack(pack) },
    ]);
  };

  const list = Array.isArray(packs) ? packs : [];
  const pickedCount = Object.keys(iconOverrides).length;
  return (
    <Section
      title="Icons"
      hint="Long-press an app and pick Change icon to choose one icon. Get icon pack apps from a store, or import a Florb icon pack: paste its JSON or its https address."
    >
      <Row label={iconPack === null ? 'No icon pack' : (list.find(pack => pack.id === iconPack)?.name ?? iconPack)} detail={describeIcons(iconPack, icons, appCount)} />
      {icons.sourceError !== null && <Row label="A pack did not download" detail={icons.sourceError} />}
      <Row role="radio" label="App icons" detail="No icon pack" checked={iconPack === null} onPress={() => updateSettings(() => ({ iconPack: null }))} />
      {packs === null && <Row label="Looking for icon packs…" />}
      {typeof packs === 'string' && <Row label="Icon packs not listed" detail={packs} />}
      {list.map(pack => {
        const { id } = pack;
        const kind = isDrawnPack(id) ? 'Drawn by Florb for every app' : isStoredPack(id) ? 'Florb pack' : 'Icon pack app';
        return (
          <Row
            key={id}
            role="radio"
            label={pack.name}
            detail={pack.version === '' ? kind : `${kind} · ${pack.version}`}
            checked={iconPack === id}
            onPress={() => updateSettings(() => ({ iconPack: id }))}
          >
            {isStoredPack(id) && <RowAction label="Remove" name={`Remove ${pack.name}`} danger onPress={() => askToRemove({ ...pack, id })} />}
          </Row>
        );
      })}
      {pickedCount > 0 && (
        <Button
          label={`Reset ${plural(pickedCount, 'picked icon')}`}
          onPress={async () => {
            if (await updateSettings(() => ({ iconOverrides: {} }))) {
              notify(`Reset ${plural(pickedCount, 'picked icon')}.`, () => updateSettings(current => ({ iconOverrides: { ...iconOverrides, ...current.iconOverrides } })));
            }
          }}
        />
      )}
      <Input multiline placeholder="Florb icon pack JSON or https address" accessibilityLabel="Florb icon pack JSON or https address" value={input} onChangeText={setInput} />
      <Button label={importing ? 'Importing…' : 'Import icon pack'} disabled={importing} onPress={runImport} />
    </Section>
  );
}
