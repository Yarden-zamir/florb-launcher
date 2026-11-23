import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import Florb from '../../specs/NativeFlorb';
import type { LauncherApp } from '../apps';
import { httpsHost, type FlorbPackId, type Settings } from '../config';
import { InvalidIconPackError, parseIconPack } from '../iconPack';
import { listIconPacks, reloadIcons, useIcons, type PackInfo } from '../icons';
import { updateConfig } from '../store';
import { Button, Row, Section, palette } from './controls';

function setIconSettings(change: Partial<Pick<Settings, 'iconPack' | 'iconOverrides' | 'iconPackSources'>>): void {
  updateConfig(current => ({ ...current, settings: { ...current.settings, ...change } }));
}

/** Pack JSON from pasted text, or from the https address in it. */
async function packText(input: string): Promise<string> {
  const trimmed = input.trim();
  if (httpsHost(trimmed) === null) {
    return trimmed;
  }
  const response = await fetch(trimmed);
  if (!response.ok) {
    throw new InvalidIconPackError(`The address answered ${response.status}`);
  }
  return response.text();
}

/** Settings > Icons: pick, import and remove icon packs. */
export function IconSettings({ settings, apps }: { settings: Settings; apps: ReadonlyArray<LauncherApp> }) {
  const icons = useIcons();
  const [packs, setPacks] = useState<PackInfo[] | null>(null);
  const [input, setInput] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(() => {
    listIconPacks()
      .then(setPacks)
      .catch(error => setMessage(`Icon packs not listed: ${error instanceof Error ? error.message : String(error)}`));
  }, []);
  useEffect(refresh, [refresh]);

  const importPack = async () => {
    setMessage('Importing…');
    try {
      const json = await packText(input);
      const pack = parseIconPack(json);
      await Florb.saveIconPack(json);
      const id: FlorbPackId = `florb:${pack.id}`;
      // A pack from an address keeps its address, so the sync server and a restore can download it again.
      const otherSources = Object.fromEntries(Object.entries(settings.iconPackSources).filter(([key]) => key !== id));
      const address = input.trim();
      setIconSettings({
        iconPack: id,
        iconPackSources: httpsHost(address) === null ? otherSources : { ...otherSources, [id]: address },
      });
      reloadIcons();
      setInput('');
      setMessage(`Imported "${pack.name}" ${pack.version}: ${Object.keys(pack.icons).length} app icons.`);
      refresh();
    } catch (error) {
      setMessage(`Not imported: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const removePack = async (pack: PackInfo) => {
    try {
      await Florb.removeIconPack(pack.id);
      const iconOverrides = Object.fromEntries(
        Object.entries(settings.iconOverrides).filter(([, override]) => override.kind !== 'pack' || override.pack !== pack.id),
      );
      const iconPackSources = Object.fromEntries(Object.entries(settings.iconPackSources).filter(([id]) => id !== pack.id));
      setIconSettings({ iconPack: settings.iconPack === pack.id ? null : settings.iconPack, iconOverrides, iconPackSources });
      refresh();
    } catch (error) {
      setMessage(`Not removed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const active = packs?.find(pack => pack.id === settings.iconPack);
  const packCount = icons.pack ? Object.keys(icons.pack.icons).length : 0;
  const fallbackCount = icons.pack ? Object.keys(icons.pack.fallback).length : 0;
  const overrideCount = Object.keys(settings.iconOverrides).length;
  const status =
    settings.iconPack === null
      ? 'Apps show their own icons.'
      : icons.loading
        ? 'Drawing icons…'
        : icons.error !== null
          ? `The pack did not load: ${icons.error}`
          : `${packCount} of ${apps.length} apps have an icon in this pack${fallbackCount > 0 ? `, ${fallbackCount} use its fallback` : ''}.`;

  return (
    <Section
      title="Icons"
      hint="Long-press an app and pick Change icon to choose one icon. Get icon pack apps from a store, or import a Florb icon pack: paste its JSON or its https address."
    >
      <Row label={active?.name ?? (settings.iconPack === null ? 'No icon pack' : settings.iconPack)} detail={status} />
      {icons.sourceError !== null && <Row label="A pack did not download" detail={icons.sourceError} />}
      <PackRow name="App icons" detail="No icon pack" selected={settings.iconPack === null} onPress={() => setIconSettings({ iconPack: null })} />
      {packs === null && <Row label="Looking for icon packs…" />}
      {packs?.map(pack => (
        <PackRow
          key={pack.id}
          name={pack.name}
          detail={`${pack.id.startsWith('florb:') ? 'Florb pack' : 'Icon pack app'}${pack.version === '' ? '' : ` · ${pack.version}`}`}
          selected={settings.iconPack === pack.id}
          onPress={() => setIconSettings({ iconPack: pack.id })}
          onRemove={pack.id.startsWith('florb:') ? () => removePack(pack) : undefined}
        />
      ))}
      {overrideCount > 0 && (
        <Button label={`Reset ${overrideCount} picked icon${overrideCount === 1 ? '' : 's'}`} onPress={() => setIconSettings({ iconOverrides: {} })} />
      )}
      <TextInput
        style={styles.input}
        multiline
        placeholder="Florb icon pack JSON or https address"
        value={input}
        onChangeText={setInput}
        autoCorrect={false}
        autoCapitalize="none"
      />
      <Button label="Import icon pack" onPress={() => importPack()} />
      {message !== null && (
        <Text style={styles.message} onPress={() => setMessage(null)}>
          {message}
        </Text>
      )}
    </Section>
  );
}

function PackRow({
  name,
  detail,
  selected,
  onPress,
  onRemove,
}: {
  name: string;
  detail: string;
  selected: boolean;
  onPress: () => void;
  onRemove?: () => void;
}) {
  return (
    <Row label={`${selected ? '● ' : '○ '}${name}`} detail={detail} onPress={onPress}>
      {onRemove !== undefined && (
        <View style={styles.remove}>
          <Text style={styles.removeText} onPress={onRemove}>
            Remove
          </Text>
        </View>
      )}
    </Row>
  );
}

const styles = StyleSheet.create({
  input: { minHeight: 64, marginHorizontal: 16, marginTop: 10, backgroundColor: palette.field, borderRadius: 10, padding: 10, fontSize: 13, textAlignVertical: 'top' },
  message: { color: palette.accent, fontSize: 14, paddingHorizontal: 16, paddingVertical: 10 },
  remove: { paddingHorizontal: 10, paddingVertical: 6 },
  removeText: { color: palette.danger, fontSize: 14 },
});
