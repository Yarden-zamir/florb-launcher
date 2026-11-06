import React, { useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { defaultAppHosts, httpsHost, hostMatches, type SitePageSpec } from '../config';
import Florb from '../../specs/NativeFlorb';
import { Button, palette } from './controls';

function hostsFromText(value: string): string[] {
  return value
    .split(',')
    .map(host => host.trim().toLowerCase())
    .filter(host => host !== '');
}

/** Edits one website page. Saving checks that the start address is https and on one of the app hosts. */
export function SiteEditor({
  site,
  onSave,
  onDelete,
  onCancel,
}: {
  site: SitePageSpec;
  onSave: (site: SitePageSpec) => void;
  onDelete: (() => void) | null;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState(site.label);
  const [url, setUrl] = useState(site.url);
  const [appHosts, setAppHosts] = useState(site.appHosts.join(', '));
  const [hostsEdited, setHostsEdited] = useState(site.appHosts.length > 0);
  const [signInHosts, setSignInHosts] = useState(site.signInHosts.join(', '));
  const [desktopMode, setDesktopMode] = useState(site.desktopMode);
  const [hiddenElements, setHiddenElements] = useState(site.hiddenElements);
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    const host = httpsHost(url);
    const hosts = hostsFromText(appHosts);
    if (label.trim() === '') {
      setError('Give the page a name.');
      return;
    }
    if (host === null) {
      setError('The address must start with https://');
      return;
    }
    // A start address outside the listed hosts would leave a blank page: add the site's whole domain.
    const allHosts = hosts.some(pattern => hostMatches(host, pattern))
      ? hosts
      : [...new Set([...defaultAppHosts(host), ...hosts])];
    onSave({
      ...site,
      label: label.trim(),
      url: url.trim(),
      appHosts: allHosts,
      signInHosts: hostsFromText(signInHosts),
      desktopMode,
      hiddenElements,
    });
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.heading}>Website page</Text>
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
        label="Pages that open in the launcher"
        hint="Host names, comma separated. *.example.com covers every subdomain. Other links open in the browser."
        value={appHosts}
        onChange={value => {
          setHostsEdited(true);
          setAppHosts(value);
        }}
      />
      <Field
        label="Sign-in pages"
        hint="These open in the page with an address bar, so you can check the site before typing a password."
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
      {error !== null && <Text style={styles.error}>{error}</Text>}
      {onDelete !== null && (
        <View style={styles.hidden}>
          <Text style={styles.label}>Hidden parts</Text>
          <Text style={styles.hint}>Parts of the site you chose not to see. They stay hidden on every visit.</Text>
          <View style={styles.buttons}>
            <Button
              label="Hide parts of this page…"
              onPress={() => {
                // Saves first, then opens the page in picker mode on the launcher.
                save();
                Florb.pickElements(site.id);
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
        {onDelete !== null && <Button label="Remove this page" onPress={onDelete} danger />}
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
  buttons: { backgroundColor: palette.card, borderRadius: 16, overflow: 'hidden' },
  hidden: { marginBottom: 16 },
  hiddenRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border },
  selector: { flex: 1, fontSize: 12, color: palette.muted, fontFamily: 'monospace' },
  showAgain: { color: palette.accent, fontSize: 14, marginLeft: 12 },
});
