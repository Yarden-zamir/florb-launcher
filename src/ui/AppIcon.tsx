import React, { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import type { LauncherApp } from '../apps';
import type { IconShape } from '../config';
import { useAppIcon } from '../icons';
import { iconRadius } from './theme';

/**
 * An app icon in the chosen shape: from the icon pack when it has one (src/iconPack.ts `resolveIcon`), else the
 * app's own. An icon file that fails shows the app's own icon. Without any image, a tile with the first letter.
 */
export function AppIcon({
  app,
  size,
  shape,
}: {
  app: LauncherApp | undefined;
  size: number;
  shape: IconShape;
}) {
  const { uri, own } = useAppIcon(app);
  const [failed, setFailed] = useState<string | null>(null);
  const shown = failed === uri ? own : uri;
  const box = { width: size, height: size, borderRadius: iconRadius(shape, size) };
  if (app === undefined || shown === '') {
    return (
      <View style={[box, styles.placeholder]}>
        <Text style={[styles.letter, { fontSize: size * 0.42 }]}>
          {(app?.label ?? '?').charAt(0).toUpperCase()}
        </Text>
      </View>
    );
  }
  return <Image source={{ uri: shown }} style={box} onError={() => shown !== own && setFailed(uri)} />;
}

const styles = StyleSheet.create({
  placeholder: {
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  letter: { color: '#ffffff', fontWeight: '600' },
});
