import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import type { LauncherApp } from '../apps';
import type { IconShape } from '../config';
import { iconRadius } from './theme';

/** An app icon in the chosen shape. Without an icon image, a tile with the first letter of the name. */
export function AppIcon({
  app,
  size,
  shape,
}: {
  app: LauncherApp | undefined;
  size: number;
  shape: IconShape;
}) {
  const box = { width: size, height: size, borderRadius: iconRadius(shape, size) };
  if (app === undefined || app.icon === '') {
    return (
      <View style={[box, styles.placeholder]}>
        <Text style={[styles.letter, { fontSize: size * 0.42 }]}>
          {(app?.label ?? '?').charAt(0).toUpperCase()}
        </Text>
      </View>
    );
  }
  return <Image source={{ uri: app.icon }} style={box} />;
}

const styles = StyleSheet.create({
  placeholder: {
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  letter: { color: '#ffffff', fontWeight: '600' },
});
