/** Line icons of the menu entries and the drop zones: 24 × 24, drawn with the text colour. */
const PATHS = {
  remove: 'M5 5h11v11H5zM14 14l6 6M20 14l-6 6',
  resize: 'M4 9V4h5M4 4l6 6M12 12h8v8h-8zM4 13v7h5',
  iconSize: 'M3 13h7v7H3zM13 4h8v8h-8zM8 9l4-4',
  gestures: 'M12 3v18M7 8l5-5 5 5M7 16l5 5 5-5',
  changeIcon: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01',
  info: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 11v6M12 7.5h.01',
  uninstall: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  open: 'M3 6h6l2 2h10v11H3z',
  cover: 'M4 4h16v16H4zM8 8h8v8H8z',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M6 15v4',
  wallpaper: 'M4 5h16v14H4zM4 15l5-4 5 4 2-2 4 3',
  recents: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7v5l3 2',
  check: 'M5 12l5 5 9-10',
  home: 'M4 11l8-7 8 7M6 10v10h12V10',
  tag: 'M4 4h8l8 8-8 8-8-8zM8.5 8.5h.01',
  rules: 'M4 6h10M4 12h16M4 18h7M17 4v4M14 16l3 3 4-5',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5',
} as const;

export type MenuIconName = keyof typeof PATHS;

export function MenuIcon({ name }: { name: MenuIconName | undefined }) {
  return (
    <svg class="menu-icon" viewBox="0 0 24 24" aria-hidden="true">
      {name !== undefined && <path d={PATHS[name]} />}
    </svg>
  );
}
