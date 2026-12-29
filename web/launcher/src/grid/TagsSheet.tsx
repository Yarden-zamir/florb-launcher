import { useState } from 'preact/hooks';
import { onTap } from '../press';
import { TAG_LIMITS, allTags, cleanTag, sameTag, type Tags } from '../rules/tags';
import { notify } from '../store';
import { Sheet } from '../ui/Sheet';

/** Long-press an app > Tags… (README R71): the app's tags, a field for a new one, and the tags of other apps. */
export function TagsSheet({ label, own, tags, onChange, onClose }: { label: string; own: ReadonlyArray<string>; tags: Tags; onChange: (list: ReadonlyArray<string>) => void; onClose: () => void }) {
  const [draft, setDraft] = useState('');
  const add = (text: string) => {
    const tag = cleanTag(text);
    if (tag === null) {
      notify(`A tag has 1 to ${TAG_LIMITS.length} characters.`);
      return;
    }
    if (own.length >= TAG_LIMITS.perApp) {
      notify(`An app has at most ${TAG_LIMITS.perApp} tags.`);
      return;
    }
    setDraft('');
    if (!own.some(other => sameTag(other, tag))) {
      onChange([...own, tag]);
    }
  };
  const others = allTags(tags).filter(tag => !own.some(other => sameTag(other, tag)));
  return (
    <Sheet title={`Tags of ${label}`} onClose={onClose}>
      <div class="row-detail">Dynamic folders can show the apps with a tag.</div>
      <div class="choice rule-chips">
        {own.map(tag => (
          <button key={tag} class="on" aria-label={`Remove tag ${tag}`} onPointerDown={onTap(() => onChange(own.filter(other => other !== tag)))}>
            {tag} ✕
          </button>
        ))}
      </div>
      <div class="row">
        <input
          class="sheet-input"
          placeholder="New tag"
          aria-label="New tag"
          maxLength={TAG_LIMITS.length}
          value={draft}
          onInput={event => setDraft(event.currentTarget.value)}
          onKeyDown={event => event.key === 'Enter' && add(draft)}
        />
        <button class="row-button" onPointerDown={onTap(() => add(draft))}>
          Add
        </button>
      </div>
      {others.length > 0 && (
        <div class="choice rule-chips">
          {others.map(tag => (
            <button key={tag} aria-label={`Add tag ${tag}`} onPointerDown={onTap(() => add(tag))}>
              + {tag}
            </button>
          ))}
        </div>
      )}
    </Sheet>
  );
}
