import React, { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { chooseLayout, setDiagnosticsEnabled, setRemoteEnabled, setRemoteServer, signIn, signOut, syncNow, useRemote, type RemoteStatus } from '../remote/runtime';
import { checkServer } from '../remote/sync';
import { Button, Input, Section, Toggle, palette } from './controls';

function describeStatus(status: RemoteStatus): string {
  switch (status.kind) {
    case 'off':
      return 'Off';
    case 'working':
      return 'Syncing…';
    case 'signed-out':
      return 'Not signed in. Tap "Sign in".';
    case 'choose':
      return `The server has another layout (revision ${status.online.revision}, by ${status.online.by}). Pick the layout to keep.`;
    case 'synced':
      return `${status.note}. Revision ${status.revision}, ${new Date(status.at).toLocaleTimeString()}.`;
    case 'error':
      return `Error: ${status.message}`;
  }
}

/** Settings > Remote control (docs/remote.md). */
export function RemoteSection() {
  const { settings, status, live } = useRemote();
  /** The address while the person types it; else the stored one shows, also when it loads after the first render. */
  const [draft, setDraft] = useState<string | null>(null);
  const [serverError, setServerError] = useState(false);
  return (
    <Section
      title="Remote control"
      hint="Sync the layout and the app list with your sync server, so you or an agent can change the launcher from a computer. On the first sync with a server that has another layout, you pick which layout to use. The other one stays: the online one in the history of the server, the one of this phone under Backup > Earlier layouts."
    >
      <Toggle label="Remote control" detail={`${describeStatus(status)}${live ? ' Live: changes show at once.' : ''}`} value={settings.enabled} onChange={setRemoteEnabled} />
      {settings.enabled && (
        <>
          <Text style={styles.label}>Server</Text>
          <Input
            style={serverError && styles.serverError}
            accessibilityLabel="Server address"
            value={draft ?? settings.server}
            onChangeText={text => {
              setDraft(text);
              setServerError(false);
            }}
            onEndEditing={() => {
              if (draft === null) {
                return;
              }
              const server = checkServer(draft);
              setServerError(server === null);
              if (server === null) {
                return;
              }
              // The same server again must not reset what is in sync.
              if (server !== settings.server) {
                setRemoteServer(server);
              }
              setDraft(null);
            }}
            keyboardType="url"
          />
          {serverError && (
            <Text style={styles.errorText} accessibilityLiveRegion="polite">
              Not saved: use an https address.
            </Text>
          )}
          <Toggle
            label="Send diagnostics to my sync server"
            detail="Short lines about icons that did not draw, failed requests, slow page switches and how Florb stopped. No contacts, notifications, searches or addresses."
            value={settings.diagnostics}
            onChange={setDiagnosticsEnabled}
          />
          {status.kind === 'signed-out' && <Button label="Sign in" primary onPress={signIn} />}
          {status.kind === 'choose' && (
            <>
              <Button label="Use this phone's layout" primary onPress={() => chooseLayout('phone')} />
              <Button label="Use the online layout" primary onPress={() => chooseLayout('online')} />
            </>
          )}
          <Button label="Sync now" onPress={() => syncNow()} />
          {status.kind !== 'signed-out' && <Button label="Sign out" danger onPress={() => signOut()} />}
        </>
      )}
    </Section>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 16, color: palette.text, marginTop: 12, marginHorizontal: 16 },
  serverError: { borderWidth: 1, borderColor: palette.danger },
  errorText: { color: palette.danger, fontSize: 13, paddingHorizontal: 16, paddingBottom: 6 },
});
