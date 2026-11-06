import { StyleSheet } from 'react-native';
import type { IconShape } from '../config';

/** One look: light text over the wallpaper, frosted panels. No light and dark variants. */
export const colors = {
  label: '#ffffff',
  labelShadow: 'rgba(0, 0, 0, 0.55)',
  folder: 'rgba(255, 255, 255, 0.22)',
  folderBorder: 'rgba(255, 255, 255, 0.28)',
  panel: 'rgba(28, 28, 32, 0.92)',
  panelText: '#f4f4f6',
  panelMuted: '#a7a7b0',
  accent: '#8fb8ff',
  danger: '#ff8a80',
  scrim: 'rgba(0, 0, 0, 0.45)',
  dropTarget: 'rgba(255, 255, 255, 0.35)',
  search: 'rgba(255, 255, 255, 0.16)',
};

export function iconRadius(shape: IconShape, size: number): number {
  switch (shape) {
    case 'circle':
      return size / 2;
    case 'squircle':
      return size * 0.32;
    case 'rounded':
      return size * 0.22;
    case 'square':
      return size * 0.06;
  }
}

export const text = StyleSheet.create({
  label: {
    color: colors.label,
    fontSize: 12,
    textAlign: 'center',
    textShadowColor: colors.labelShadow,
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
});
