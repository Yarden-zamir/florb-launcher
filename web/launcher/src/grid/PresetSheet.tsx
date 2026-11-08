import { PRESETS, tagPreset, type Preset } from '../rules/presets';
import { Sheet, SheetButton } from '../ui/Sheet';

/** Grid menu > Add dynamic folder… (README R70): the presets, and one per tag that apps have. Edit rules… changes it later. */
export function PresetSheet({ tags, bottom, onPick, onClose }: { tags: ReadonlyArray<string>; bottom: number; onPick: (preset: Preset) => void; onClose: () => void }) {
  return (
    <Sheet title="Add dynamic folder" bottom={bottom} onClose={onClose}>
      <div class="row-detail">A folder that fills itself by rules. Long-press it, then Edit rules…, to change what it shows.</div>
      {PRESETS.map(preset => (
        <SheetButton key={preset.name} label={preset.name} onPress={() => onPick(preset)} />
      ))}
      {tags.length === 0 ? (
        <div class="row-detail">To add a folder by tag, long-press an app, then Tags….</div>
      ) : (
        tags.map(tag => <SheetButton key={`tag:${tag}`} label={`Tag: ${tag}`} onPress={() => onPick(tagPreset(tag))} />)
      )}
    </Sheet>
  );
}
