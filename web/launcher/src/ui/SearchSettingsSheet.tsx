/**
 * Search settings (README R54, R64, R66): sources and their order, rows of each group, what contacts show, the web
 * search engine, recent results, behaviour, the apps for each kind of action, hidden apps, and the swipe actions of each
 * result type. Each change is stored at once (`searchSettings`), so it syncs with the layout.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { moveInList } from '../grid';
import { onTap, press } from '../press';
import { parseSearchHandlers, type AppEntry, type SearchHandlerApps } from '../protocol';
import {
  CONTACT_DETAIL_CHOICES,
  ENGINES,
  HANDLER_KINDS,
  isEngineTemplate,
  LIMITED_GROUPS,
  ORDERED_GROUPS,
  RECENTS_KEEP,
  SEARCH_SETTINGS_KEY,
  SEARCH_SOURCES,
  SWIPE_ACTION_NAMES,
  SWIPE_TYPES,
  toStored,
  withAllowed,
  withBlocked,
  withDefault,
  type Engine,
  type HandlerKind,
  type OrderedGroup,
  type SearchSettings,
  type SwipeAction,
  type SwipeType,
} from '../search/settings';
import { call, setData } from '../store';
import { AppList } from './AppList';
import { Icon } from './Icon';
import { Pick, Sheet, SheetButton, Stepper, Toggle } from './Sheet';

export function saveSearchSettings(settings: SearchSettings): void {
  setData({ [SEARCH_SETTINGS_KEY]: toStored(settings) });
}

/** The groups in their order: a long press lifts one, a move puts it at another place. */
function OrderList({ order, onChange }: { order: ReadonlyArray<OrderedGroup>; onChange: (order: OrderedGroup[]) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const [lifted, setLifted] = useState<{ readonly id: OrderedGroup; readonly at: number } | null>(null);
  const placed = (id: OrderedGroup, at: number) => moveInList(order, order.indexOf(id), at);
  const indexAt = (y: number): number => {
    const middles = [...(list.current?.children ?? [])].map(row => row.getBoundingClientRect()).map(box => box.top + box.height / 2);
    const index = middles.findIndex(middle => y < middle);
    return index === -1 ? middles.length - 1 : index;
  };
  const pressRow = (id: OrderedGroup) => (event: PointerEvent) => {
    let at = order.indexOf(id);
    press(event, {
      onLongPress: () => {
        call({ type: 'haptic', kind: 'pick' });
        setLifted({ id, at });
      },
      onDragStart: () => undefined,
      onDragMove: now => {
        at = indexAt(now.y);
        setLifted({ id, at });
      },
      onDragEnd: (_now, cancelled) => {
        setLifted(null);
        if (!cancelled) {
          onChange(placed(id, at));
          call({ type: 'haptic', kind: 'drop' });
        }
      },
      onRelease: () => setLifted(null),
    });
  };
  return (
    <div ref={list}>
      {(lifted === null ? order : placed(lifted.id, lifted.at)).map(id => (
        <div key={id} class={`row order-row${lifted?.id === id ? ' lifted' : ''}`} onPointerDown={pressRow(id)}>
          <span class="row-label">{ORDERED_GROUPS.find(group => group.id === id)?.label}</span>
          <span class="drag-handle" aria-hidden="true">
            ≡
          </span>
        </div>
      ))}
    </div>
  );
}

/** The set with `value` in it, or without it. */
function withMember<T>(set: ReadonlySet<T>, value: T, member: boolean): ReadonlySet<T> {
  return member ? new Set([...set, value]) : new Set([...set].filter(other => other !== value));
}

/** Apps in a list with ✕ to take one out. */
function AppChips({ packages, apps, onRemove }: { packages: ReadonlyArray<string>; apps: ReadonlyMap<string, AppEntry>; onRemove: (packageName: string) => void }) {
  if (packages.length === 0) {
    return null;
  }
  return (
    <div class="settings-apps">
      {packages.map(packageName => (
        <button key={packageName} class="search-chip" aria-label={`Allow ${apps.get(packageName)?.label ?? packageName} again`} onPointerDown={onTap(() => onRemove(packageName))}>
          <Icon app={apps.get(packageName)} size={16} shape="rounded" />
          <span class="search-chip-label">{apps.get(packageName)?.label ?? packageName}</span>
          <span aria-hidden="true">✕</span>
        </button>
      ))}
    </div>
  );
}

type Picker =
  | { readonly kind: 'default'; readonly handler: HandlerKind }
  | { readonly kind: 'block'; readonly handler: HandlerKind }
  | { readonly kind: 'hide' };

/** The apps that can do each kind of action, from the phone. Null until they come. */
function useHandlerApps(): SearchHandlerApps | null {
  const [apps, setApps] = useState<SearchHandlerApps | null>(null);
  useEffect(() => {
    let live = true;
    call({ type: 'searchHandlers' }).then(value => live && value !== null && setApps(parseSearchHandlers(value)));
    return () => {
      live = false;
    };
  }, []);
  return apps;
}

export function SearchSettingsSheet({
  settings,
  apps,
  permissions,
  onClose,
}: {
  settings: SearchSettings;
  apps: ReadonlyArray<AppEntry>;
  /** Buttons for the Android permissions that search still needs. */
  permissions: ReadonlyArray<{ readonly label: string; readonly run: () => void }>;
  onClose: () => void;
}) {
  const save = saveSearchSettings;
  const byName = useMemo(() => new Map(apps.map(app => [app.packageName, app])), [apps]);
  const handlerApps = useHandlerApps();
  const [picker, setPicker] = useState<Picker | null>(null);
  const [template, setTemplate] = useState(settings.engine.kind === 'custom' ? settings.engine.template : '');
  const label = (packageName: string) => byName.get(packageName)?.label ?? packageName;

  if (picker !== null) {
    const handler = picker.kind === 'hide' ? null : picker.handler;
    const candidates = handler === null || handlerApps === null ? apps : apps.filter(app => handlerApps[handler].includes(app.packageName));
    const name = handler === null ? '' : HANDLER_KINDS.find(kind => kind.id === handler)?.label ?? handler;
    const title = picker.kind === 'default' ? `App for ${name}` : picker.kind === 'block' ? `Never use for ${name}` : 'Hide from search';
    return (
      <AppList
        title={title}
        apps={candidates}
       
        onClose={() => setPicker(null)}
        onPick={app => {
          if (picker.kind === 'default') {
            save(withDefault(settings, picker.handler, app.packageName));
          } else {
            save(withBlocked(settings, handler, app.packageName));
          }
          setPicker(null);
        }}
      />
    );
  }

  const engine: Engine['kind'] = settings.engine.kind;
  return (
    <Sheet title="Search settings" onClose={onClose}>
      <h3>Sources</h3>
      {SEARCH_SOURCES.map(source => (
        <Toggle
          key={source.id}
          label={source.label}
          value={!settings.off.has(source.id)}
          onChange={on => save({ ...settings, off: withMember(settings.off, source.id, !on) })}
        />
      ))}
      {permissions.map(permission => (
        <SheetButton key={permission.label} label={permission.label} onPress={permission.run} />
      ))}

      <h3>Order</h3>
      <p class="row-detail">Long-press a group and move it. Contacts, events and launcher panes always come after these, so no row moves when they come.</p>
      <OrderList order={settings.order} onChange={order => save({ ...settings, order })} />

      <h3>Most rows</h3>
      {LIMITED_GROUPS.map(group => (
        <Stepper key={group.id} label={group.label} value={settings.max[group.id]} range={[1, group.most]} onChange={value => save({ ...settings, max: { ...settings.max, [group.id]: value } })} />
      ))}

      <h3>Contacts</h3>
      {CONTACT_DETAIL_CHOICES.map(choice => (
        <Toggle
          key={choice.id}
          label={choice.label}
          value={settings.contactDetails.has(choice.id)}
          onChange={on => save({ ...settings, contactDetails: withMember(settings.contactDetails, choice.id, on) })}
        />
      ))}
      <Toggle label="App buttons (WhatsApp, Telegram…)" value={settings.contactApps} onChange={contactApps => save({ ...settings, contactApps })} />

      <h3>Web search</h3>
      <Pick
        label="Engine"
        options={[...ENGINES.map(entry => ({ value: entry.id, label: entry.label })), { value: 'custom' as const, label: 'Custom' }]}
        value={engine}
        onChange={kind => {
          if (kind !== 'custom') {
            save({ ...settings, engine: { kind } });
          } else if (isEngineTemplate(template)) {
            save({ ...settings, engine: { kind, template } });
          } else {
            // The custom engine takes effect once its address is valid.
            setTemplate(current => current || 'https://');
          }
        }}
      />
      {(engine === 'custom' || template !== '') && (
        <div class="row wrap">
          <input
            class="picker-filter"
            aria-label="Custom search address"
            placeholder="https://example.com/search?q=%s"
            value={template}
            onInput={event => setTemplate(event.currentTarget.value)}
            onBlur={() => isEngineTemplate(template) && save({ ...settings, engine: { kind: 'custom', template } })}
          />
          {template !== '' && !isEngineTemplate(template) && <p class="row-detail">An https address with %s where the words go.</p>}
        </div>
      )}

      <h3>Recent results</h3>
      <Toggle label="Remember what I open" value={settings.recents.record} onChange={record => save({ ...settings, recents: { ...settings.recents, record } })} />
      <Stepper label="Keep" value={settings.recents.keep} range={[RECENTS_KEEP.min, RECENTS_KEEP.max]} step={5} onChange={keep => save({ ...settings, recents: { ...settings.recents, keep } })} />

      <h3>Behaviour</h3>
      <Toggle label="Enter opens the first result" value={settings.enterOpensFirst} onChange={enterOpensFirst => save({ ...settings, enterOpensFirst })} />
      <Toggle label="Keyboard at once" value={settings.keyboardAtOnce} onChange={keyboardAtOnce => save({ ...settings, keyboardAtOnce })} />
      <Pick
        label="Letters match"
        options={[
          { value: 'anywhere', label: 'Anywhere' },
          { value: 'start', label: 'Word starts' },
        ]}
        value={settings.match}
        onChange={match => save({ ...settings, match })}
      />

      <h3>Apps for actions</h3>
      {HANDLER_KINDS.map(kind => {
        const chosen = settings.handlers.defaults[kind.id];
        return (
          <div key={kind.id} class="handler-kind">
            <div class="row" role="button" aria-label={`App for ${kind.label}`} onPointerDown={onTap(() => setPicker({ kind: 'default', handler: kind.id }))}>
              <span class="row-label">{kind.label}</span>
              <span class="row-value">{chosen === undefined ? 'Android default' : label(chosen)}</span>
            </div>
            {chosen !== undefined && (
              <button class="row-button" onPointerDown={onTap(() => save(withDefault(settings, kind.id, null)))}>
                Use Android default
              </button>
            )}
            <AppChips packages={settings.handlers.blocked[kind.id] ?? []} apps={byName} onRemove={app => save(withAllowed(settings, kind.id, app))} />
            <button class="row-button" onPointerDown={onTap(() => setPicker({ kind: 'block', handler: kind.id }))}>
              Never use an app for {kind.label.toLocaleLowerCase()}…
            </button>
          </div>
        );
      })}

      <h3>Hidden from search</h3>
      <p class="row-detail">These apps show in no row and no button, and never open a search result.</p>
      <AppChips packages={settings.handlers.hidden} apps={byName} onRemove={app => save(withAllowed(settings, null, app))} />
      <button class="row-button" onPointerDown={onTap(() => setPicker({ kind: 'hide' }))}>
        Hide an app…
      </button>

      <h3>Swipe actions</h3>
      {(Object.keys(SWIPE_TYPES) as SwipeType[]).map(type => (
        <div key={type} class="swipe-type">
          <div class="row-label">{SWIPE_TYPES[type].label}</div>
          {(['right', 'left'] as const).map(side => (
            <Pick
              key={side}
              label={side === 'right' ? 'Swipe right' : 'Swipe left'}
              options={[{ value: 'none', label: 'None' }, ...SWIPE_TYPES[type].actions.map(action => ({ value: action as string, label: SWIPE_ACTION_NAMES[action as SwipeAction] }))]}
              value={settings.swipes[type][side] ?? 'none'}
              onChange={choice =>
                save({ ...settings, swipes: { ...settings.swipes, [type]: { ...settings.swipes[type], [side]: choice === 'none' ? null : (choice as SwipeAction) } } })
              }
            />
          ))}
        </div>
      ))}
    </Sheet>
  );
}
