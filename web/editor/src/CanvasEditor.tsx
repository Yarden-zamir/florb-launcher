/**
 * A canvas pane in the layout editor (README R75): the tiles at their places on a phone screen, with the phone's rules
 * (web/launcher/src/canvas.ts). Drag a tile to move it; drag the corner of the selected tile to size it, the dot above
 * it to turn it. The panel under the screen edits the selected tile: its box, its layer, a text label, and removes it.
 */
import { useRef, useState } from 'preact/hooks';
import { added, canTurn, DEFAULT_TEXT, layered, moved, removed, replaced, resized, rotationOf, turned, type LayerMove } from '../../launcher/src/canvas';
import { DEFAULT_GLANCE, dateText } from '../../launcher/src/glance';
import { CANVAS_LIMITS, EMPTY_CANVAS, KEYS, TEXT_ALIGNS, isIconTile, toJson, type CanvasData, type CanvasItem, type LauncherData, type TextTile } from '../../launcher/src/model';
import { TileIcon } from '../../launcher/src/ui/TileIcon';
import { WidgetFrame } from '../../launcher/src/ui/WidgetFrame';
import { widgetFrameSrc } from '../../launcher/src/widget';
import { setLauncherKeys, type Edit } from './layout';
import { appOptions, tileName, type Apps } from './names';
import { Button, Field, followPointer, keys, SectionLabel, Segmented, Select, Stepper, Switch } from './ui';

/** The phone screen in CSS pixels of the editor; the canvas stores CSS pixels of a phone 412 wide. */
const SCREEN = { width: 412 * 0.8, height: 915 * 0.8 } as const;
const SCALE = 0.8;
const ALIGN_TEXT = { start: 'Left', center: 'Centre', end: 'Right' } as const;
const LAYER_TEXT: Readonly<Record<LayerMove, string>> = { front: 'To front', forward: 'Forward', backward: 'Backward', back: 'To back' };

export function CanvasEditor({
  paneId,
  label,
  data,
  apps,
  installed,
  panes,
  edit,
}: {
  paneId: string;
  label: string;
  data: LauncherData;
  apps: Apps;
  installed: ReadonlyArray<string>;
  panes: ReadonlyArray<{ id: string; label: string }>;
  edit: Edit;
}) {
  const canvas = data.canvases[paneId] ?? EMPTY_CANVAS;
  const [selected, setSelected] = useState<string | null>(null);
  const [live, setLive] = useState<CanvasItem | null>(null);
  const save = (next: CanvasData) => edit(config => setLauncherKeys(config, { [KEYS.canvas(paneId)]: toJson(next) }));
  const saveItems = (items: ReadonlyArray<CanvasItem>) => save({ ...canvas, items });
  /** The items of the last render, for a drag that started before it: a field commits its text when a press starts. */
  const latestItems = useRef(canvas.items);
  latestItems.current = canvas.items;
  const item = canvas.items.find(candidate => candidate.id === selected) ?? null;
  const shown = (candidate: CanvasItem) => (live?.id === candidate.id ? live : candidate);

  /** Follows the mouse from `event` on; `boxAt` gives the item for a pointer at page pixels x, y. */
  const track = (event: PointerEvent, base: CanvasItem, boxAt: (x: number, y: number, startX: number, startY: number) => CanvasItem) => {
    setSelected(base.id);
    const startX = event.clientX;
    const startY = event.clientY;
    let latest: CanvasItem | null = null;
    const move = (moveEvent: PointerEvent) => {
      latest = boxAt(moveEvent.clientX, moveEvent.clientY, startX, startY);
      setLive(latest);
    };
    followPointer(event, move, lifted => {
      setLive(null);
      if (lifted && latest !== null) {
        const tile = latestItems.current.find(candidate => candidate.id === base.id)?.tile ?? base.tile;
        saveItems(replaced(latestItems.current, { ...latest, tile } as CanvasItem));
      }
    });
  };

  const pressItem = (base: CanvasItem) => (event: PointerEvent) =>
    track(event, base, (x, y, startX, startY) => moved(base, base.x + (x - startX) / SCALE, base.y + (y - startY) / SCALE, canvas.snap));

  const pressSize = (base: CanvasItem) => (event: PointerEvent) => {
    const angle = (rotationOf(base) * Math.PI) / 180;
    track(event, base, (x, y, startX, startY) => {
      const dx = (x - startX) / SCALE;
      const dy = (y - startY) / SCALE;
      const local = { x: dx * Math.cos(angle) + dy * Math.sin(angle), y: -dx * Math.sin(angle) + dy * Math.cos(angle) };
      const next = resized(base, base.w + 2 * local.x, base.h + 2 * local.y, canvas.snap);
      return moved(next, base.x + base.w / 2 - next.w / 2, base.y + base.h / 2 - next.h / 2, false);
    });
  };

  const pressTurn = (base: CanvasItem, screen: HTMLElement) => (event: PointerEvent) => {
    const rect = screen.getBoundingClientRect();
    const cx = rect.left + (base.x + base.w / 2) * SCALE;
    const cy = rect.top + (base.y + base.h / 2) * SCALE;
    track(event, base, (x, y) => turned(base, (Math.atan2(y - cy, x - cx) * 180) / Math.PI + 90, canvas.snap));
  };

  const addTile = (tile: CanvasItem['tile']) => {
    const next = added(canvas, tile, { x: 412 / 2, y: 915 / 3 }, 412);
    if (next !== null) {
      save(next);
      setSelected(next.items[next.items.length - 1].id);
    }
  };

  const view = (candidate: CanvasItem) => {
    const tile = candidate.tile;
    const box = shown(candidate);
    if (isIconTile(tile)) {
      const size = Math.max(16, Math.min(box.w, box.h - 22) - 8) * SCALE;
      return (
        <div class="canvas-ed-icon">
          <TileIcon tile={tile} apps={apps} size={size} shape={data.grid.iconShape} privateImages={false} />
          {data.grid.showLabels && <span>{tileName(candidate.tile, apps, panes)}</span>}
        </div>
      );
    }
    switch (tile.kind) {
      case 'text':
        return (
          <div class="canvas-ed-text" style={{ fontSize: `${tile.size * SCALE}px`, fontWeight: tile.bold ? 700 : 400, textAlign: tile.align }}>
            {tile.text}
          </div>
        );
      case 'widget':
        return <WidgetFrame src={widgetFrameSrc(tile.widget)} title="Widget" />;
      case 'glance':
        return (
          <div class="canvas-ed-box">
            <strong>{dateText(new Date())}</strong>
            <span>Next event · weather · status lines</span>
          </div>
        );
      default:
        return <div class="canvas-ed-box">{tileName(candidate.tile, apps, panes)}</div>;
    }
  };

  const screen = useRef<HTMLDivElement>(null);
  return (
    <div class="card summary">
      <div class="section-label">Canvas · {label} · {canvas.items.length} tiles</div>
      <div class="button-row wrap">
        <Button tip="A text label in the middle of the screen. Edit its words below." onClick={() => addTile(DEFAULT_TEXT)}>
          Add text
        </Button>
        <Button tip="An At a Glance tile (R74): the date, the next event, the weather and status lines." onClick={() => addTile(DEFAULT_GLANCE)}>
          Add At a Glance
        </Button>
        <Select label="App" tip="Add an app of the phone to the canvas." pick="Add app…" options={appOptions(apps, installed)} onChange={packageName => addTile({ kind: 'app', packageName })} />
        <Switch label="Snap to 8 px" tip="Moves and sizes snap to 8 pixels, turns to 15°. The phone uses the same setting." checked={canvas.snap} onChange={snap => save({ ...canvas, snap })} />
      </div>
      <div
        class="canvas-ed screen"
        ref={screen}
        style={{ width: `${SCREEN.width}px`, height: `${SCREEN.height}px` }}
        onPointerDown={() => setSelected(null)}
      >
        {canvas.items.map(candidate => {
          const box = shown(candidate);
          return (
            <div
              key={candidate.id}
              class={`canvas-ed-item${candidate.id === selected ? ' selected' : ''}`}
              data-tip={tileName(candidate.tile, apps, panes)}
              style={{ transform: `translate(${box.x * SCALE}px, ${box.y * SCALE}px) rotate(${rotationOf(box)}deg)`, width: `${box.w * SCALE}px`, height: `${box.h * SCALE}px` }}
              onPointerDown={pressItem(candidate)}
              {...keys(tileName(candidate.tile, apps, panes), () => setSelected(candidate.id), (dx, dy) => {
                const step = canvas.snap ? 8 : 1;
                saveItems(replaced(canvas.items, moved(candidate, candidate.x + dx * step, candidate.y + dy * step, canvas.snap)));
              })}
            >
              {view(candidate)}
              {candidate.id === selected && (
                <>
                  <div class="canvas-ed-size" aria-label="Size" onPointerDown={pressSize(candidate)} />
                  {canTurn(candidate.tile) && <div class="canvas-ed-turn" aria-label="Turn" onPointerDown={event => screen.current !== null && pressTurn(candidate, screen.current)(event)} />}
                </>
              )}
            </div>
          );
        })}
      </div>
      {item === null ? (
        <p class="muted small">Click a tile to edit it. The phone adds folders, dynamic folders, widgets and portals: long-press an empty place of the canvas.</p>
      ) : (
        <ItemFields item={item} name={tileName(item.tile, apps, panes)} canvas={canvas} saveItems={saveItems} onRemoved={() => setSelected(null)} />
      )}
    </div>
  );
}

function ItemFields({ item, name, canvas, saveItems, onRemoved }: { item: CanvasItem; name: string; canvas: CanvasData; saveItems: (items: ReadonlyArray<CanvasItem>) => void; onRemoved: () => void }) {
  const set = (next: CanvasItem) => saveItems(replaced(canvas.items, next));
  const step = canvas.snap ? 8 : 1;
  const [low, high] = CANVAS_LIMITS.position;
  const setText = (tile: TextTile) => set({ ...item, tile });
  return (
    <div class="panel-body">
      <SectionLabel>{name}</SectionLabel>
      <div class="canvas-ed-fields">
        <Stepper label="X" tip="Pixels from the left edge of the phone screen." value={item.x} min={low} max={high} step={step} onChange={x => set(moved(item, x, item.y, canvas.snap))} />
        <Stepper label="Y" tip="Pixels from the top edge of the phone screen." value={item.y} min={low} max={high} step={step} onChange={y => set(moved(item, item.x, y, canvas.snap))} />
        <Stepper label="Width" tip="The width in pixels of the phone." value={item.w} min={CANVAS_LIMITS.size[0]} max={CANVAS_LIMITS.size[1]} step={step} onChange={w => set(resized(item, w, item.h, canvas.snap))} />
        <Stepper label="Height" tip="The height in pixels of the phone." value={item.h} min={CANVAS_LIMITS.size[0]} max={CANVAS_LIMITS.size[1]} step={step} onChange={h => set(resized(item, item.w, h, canvas.snap))} />
        {canTurn(item.tile) && (
          <Stepper label="Turn (°)" tip="Degrees clockwise around the centre." value={rotationOf(item)} min={-165} max={180} step={canvas.snap ? 15 : 1} onChange={angle => set(turned(item, angle, canvas.snap))} />
        )}
      </div>
      <div class="button-row wrap">
        {(Object.keys(LAYER_TEXT) as LayerMove[]).map(move => (
          <Button key={move} tip={`Move this tile ${LAYER_TEXT[move].toLowerCase()} in the layers.`} onClick={() => saveItems(layered(canvas.items, item.id, move))}>
            {LAYER_TEXT[move]}
          </Button>
        ))}
      </div>
      {item.tile.kind === 'text' &&
        (() => {
          const tile = item.tile;
          return (
            <>
              <Field label="Text" tip="The words of the label, 1 to 500 characters." value={tile.text} onCommit={text => text.trim() !== '' && setText({ ...tile, text: text.trim().slice(0, CANVAS_LIMITS.text) })} />
              <Stepper label="Size" tip="The font size in pixels." value={tile.size} min={CANVAS_LIMITS.textSize[0]} max={CANVAS_LIMITS.textSize[1]} step={2} onChange={size => setText({ ...tile, size })} />
              <Switch label="Bold" tip="Bold letters." checked={tile.bold} onChange={bold => setText({ ...tile, bold })} />
              <Segmented label="Align" value={tile.align} options={TEXT_ALIGNS.map(align => ({ value: align, text: ALIGN_TEXT[align], tip: `${ALIGN_TEXT[align]} in its box.` }))} onChange={align => setText({ ...tile, align })} />
            </>
          );
        })()}
      <div class="button-row">
        <Button
          danger
          tip="Remove this tile from the canvas."
          onClick={() => {
            saveItems(removed(canvas.items, item.id));
            onRemoved();
          }}
        >
          Remove
        </Button>
      </div>
    </div>
  );
}
