import React, { useState } from 'react';
import { StyleSheet, Text, TextInput } from 'react-native';
import { chooseLayout, setDiagnosticsEnabled, setRemoteEnabled, setRemoteServer, signIn, signOut, syncNow, useRemote, type RemoteStatus } from '../remote/runtime';
import { Button, Row, Section, Toggle, palette } from './controls';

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
  const [server, setServer] = useState(settings.server);
  const [serverError, setServerError] = useState(false);
  return (
    <Section
      title="Remote control"
      hint="Sync the layout and the app list with your sync server, so you or an agent can change the launcher from a computer. On the first sync with a server that has another layout, you pick which layout to use. The other one stays: the online one in the history of the server, the one of this phone under Backup > Earlier layouts."
    >
      <Toggle label="Remote control" detail={`${describeStatus(status)}${live ? ' Live: changes show at once.' : ''}`} value={settings.enabled} onChange={setRemoteEnabled} />
      {settings.enabled && (
        <>
          <Row label="Server">
            <TextInput
              style={[styles.server, serverError && styles.serverError]}
              value={server}
              onChangeText={text => {
                setServer(text);
                setServerError(false);
              }}
              onEndEditing={() => {
                if (server !== settings.server) {
                  setServerError(!setRemoteServer(server));
                }
              }}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
          </Row>
          {serverError && <Text style={styles.errorText}>Use an https address.</Text>}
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
  server: { flex: 2, fontSize: 14, color: palette.text, backgroundColor: palette.field, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
  serverError: { borderWidth: 1, borderColor: palette.danger },
  errorText: { color: palette.danger, fontSize: 13, paddingHorizontal: 16, paddingVertical: 6 },
});
