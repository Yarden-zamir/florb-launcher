import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import { colors } from './theme';

export type MenuEntry = {
  readonly label: string;
  readonly onPress: () => void;
  readonly danger?: boolean;
};

export type MenuRequest = {
  /** The touch that opened the menu, in page coordinates. */
  readonly at: { readonly x: number; readonly y: number };
  readonly title: string;
  readonly entries: ReadonlyArray<MenuEntry>;
};

export const touchPoint = ({ nativeEvent }: GestureResponderEvent): MenuRequest['at'] => ({ x: nativeEvent.pageX, y: nativeEvent.pageY });

/** At Android's normal text size (README R91). */
const WIDTH = 250;
/** The space between the touch and the menu, so the finger does not cover it. */
const GAP = 34;
const EDGE = 24;

/** A context menu on the side of the touch with more room; it scrolls when it is taller. Tapping outside closes it. */
export function Menu({ request, onClose }: { request: MenuRequest; onClose: () => void }) {
  const screen = useWindowDimensions();
  const width = Math.min(WIDTH * screen.fontScale, screen.width - 24);
  const { x, y } = request.at;
  const below = y < screen.height / 2;
  const place = below ? { top: y + GAP, maxHeight: screen.height - y - GAP - EDGE } : { bottom: screen.height - y + GAP, maxHeight: y - GAP - EDGE };
  const left = Math.min(Math.max(12, x - width / 2), screen.width - width - 12);

  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close the menu" />
      <ScrollView style={[styles.menu, { left, width }, place]}>
        <Text style={styles.title} accessibilityRole="header">
          {request.title}
        </Text>
        {request.entries.map((entry, index) => (
          <Pressable
            key={index}
            style={({ pressed }) => [styles.entry, pressed && styles.pressed]}
            accessibilityRole="menuitem"
            onPress={() => {
              onClose();
              entry.onPress();
            }}
          >
            <Text style={[styles.text, entry.danger && styles.danger]}>{entry.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  menu: { position: 'absolute', backgroundColor: colors.panel, borderRadius: 18, paddingVertical: 6, elevation: 12 },
  title: { color: colors.panelMuted, fontSize: 13, paddingHorizontal: 18, paddingVertical: 12 },
  entry: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 10 },
  pressed: { backgroundColor: 'rgba(255, 255, 255, 0.08)' },
  text: { color: colors.panelText, fontSize: 15 },
  danger: { color: colors.danger },
});
