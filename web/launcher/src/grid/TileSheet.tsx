import { resolveFolderStyle, withOwnStyle } from '../folderStyle';
import { isFolder, type AnyFolderTile, type CanvasTile, type GlanceTile, type LauncherData } from '../model';
import type { AppEntry, LauncherState } from '../protocol';
import type { RuleFacts } from '../rules/match';
import { GlanceSheet } from '../ui/GlanceSheet';
import { FolderStyleSheet } from './FolderStyleSheet';
import { RuleSheet } from './RuleSheet';

/** The settings of one tile that open from its menu: At a Glance, the rules of a dynamic folder, the style of a folder. */
export type TileSheetKind = 'glance' | 'rules' | 'style';

/** The settings sheet of one tile of a grid or a canvas. Each change goes out with `onChange`. Nothing for a tile that is gone. */
export function TileSheet({
  kind,
  tile,
  state,
  data,
  apps,
  facts,
  onChange,
  onClose,
}: {
  kind: TileSheetKind;
  tile: CanvasTile | undefined;
  state: LauncherState;
  data: LauncherData;
  apps: ReadonlyMap<string, AppEntry>;
  facts: RuleFacts;
  /** The same kind of tile as `tile`. */
  onChange: (tile: GlanceTile | AnyFolderTile) => void;
  onClose: () => void;
}) {
  if (tile === undefined) {
    return null;
  }
  if (kind === 'glance' && tile.kind === 'glance') {
    return <GlanceSheet tile={tile} apps={state.apps} locationAllowed={state.access.location} onChange={onChange} onClose={onClose} />;
  }
  if (kind === 'rules' && tile.kind === 'dynamic') {
    return <RuleSheet name={tile.name} rule={tile.rule} facts={facts} apps={apps} grid={data.grid} onChange={rule => onChange({ ...tile, rule })} onClose={onClose} />;
  }
  if (kind === 'style' && isFolder(tile)) {
    return <FolderStyleSheet level="one" style={tile.style ?? {}} base={resolveFolderStyle(data.grid, tile.kind, undefined)} onChange={style => onChange(withOwnStyle(tile, style))} onClose={onClose} />;
  }
  return null;
}
