import React from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { colors } from './theme';

export type MenuEntry = {
  readonly label: string;
  readonly onPress: () => void;
  readonly danger?: boolean;
};

export type MenuRequest = {
  /** The area that the menu belongs to, in page coordinates. */
  readonly anchor: { x: number; y: number; width: number; height: number };
  readonly title?: string;
  readonly entries: ReadonlyArray<MenuEntry>;
};

const WIDTH = 230;

/** A context menu next to its anchor, above it when there is no room below. Tapping outside closes it. */
export function Menu({ request, onClose }: { request: MenuRequest; onClose: () => void }) {
  const screen = useWindowDimensions();
  const rows = request.entries.length + (request.title ? 1 : 0);
  const height = rows * 46 + 12;
  const { anchor } = request;
  const below = anchor.y + anchor.height + 6;
  const top = below + height < screen.height - 24 ? below : Math.max(24, anchor.y - height - 6);
  const left = Math.min(Math.max(12, anchor.x + anchor.width / 2 - WIDTH / 2), screen.width - WIDTH - 12);

  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[styles.menu, { top, left }]}>
        {request.title !== undefined && (
          <Text style={styles.title} numberOfLines={1}>
            {request.title}
          </Text>
        )}
        {request.entries.map(entry => (
          <Pressable
            key={entry.label}
            style={({ pressed }) => [styles.entry, pressed && styles.pressed]}
            onPress={() => {
              onClose();
              entry.onPress();
            }}
          >
            <Text style={[styles.text, entry.danger && styles.danger]}>{entry.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  menu: {
    position: 'absolute',
    width: WIDTH,
    backgroundColor: colors.panel,
    borderRadius: 18,
    paddingVertical: 6,
    elevation: 12,
  },
  title: { color: colors.panelMuted, fontSize: 13, paddingHorizontal: 18, paddingVertical: 12 },
  entry: { paddingHorizontal: 18, paddingVertical: 13 },
  pressed: { backgroundColor: 'rgba(255, 255, 255, 0.08)' },
  text: { color: colors.panelText, fontSize: 15 },
  danger: { color: colors.danger },
});
