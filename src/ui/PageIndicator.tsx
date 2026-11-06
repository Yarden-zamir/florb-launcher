import React from 'react';
import { StyleSheet, View } from 'react-native';
import type { Config } from '../config';

const DOT = 6;
const GAP = 5;

/** A small map of all pages. The page it sits on is the bright one. */
export function PageIndicator({ config, pageId }: { config: Config; pageId: string }) {
  const xs = config.pages.map(page => page.at.x);
  const ys = config.pages.map(page => page.at.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return (
    <View style={{ width: (maxX - minX + 1) * (DOT + GAP), height: (maxY - minY + 1) * (DOT + GAP) }}>
      {config.pages.map(page => (
        <View
          key={page.id}
          style={[
            styles.dot,
            page.id === pageId && styles.current,
            page.kind === 'site' && styles.site,
            { left: (page.at.x - minX) * (DOT + GAP), top: (maxY - page.at.y) * (DOT + GAP) },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  dot: {
    position: 'absolute',
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    backgroundColor: 'rgba(255, 255, 255, 0.45)',
  },
  site: { borderRadius: 1.5 },
  current: { backgroundColor: '#ffffff', transform: [{ scale: 1.25 }] },
});
