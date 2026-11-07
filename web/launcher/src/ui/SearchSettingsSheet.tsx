/**
 * Search settings (README R54, R64, R66): sources and their order, rows of each group, what contacts show, the web
 * search engine, recent results, behaviour, the apps for each kind of action, hidden apps, and the swipe actions of each
 * result type. Each change is stored at once (`searchSettings`), so it syncs with the layout.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { press } from '../press';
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
} from '../searchSettings';
import { call, setData } from '../store';
import { AppList } from './GesturesSheet';
import { Icon } from './Icon';
import { Sheet, Stepper, Toggle } from './Sheet';

function tap(run: () => void) {
  return (event: PointerEvent) => press(event, { onTap: run });
}

export function saveSearchSettings(settings: SearchSettings): void {
  setData({ [SEARCH_SETTINGS_KEY]: toStored(settings) });
}

/** Buttons of which one is on. */
function Pick<T extends string>({ label, options, value, onChange }: { label: string; options: ReadonlyArray<{ readonly id: T; readonly label: string }>; value: T; onChange: (value: T) => void }) {
  return (
    <div class="row wrap">
      <span class="row-label">{label}</span>
      <div class="choice" role="radiogroup" aria-label={label}>
        {options.map(option => (
          <button key={option.id} role="radio" aria-checked={option.id === value} class={option.id === value ? 'on' : ''} onPointerDown={tap(() => onChange(option.id))}>
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The groups in their order: a long press lifts one, a move puts it at another place. */
function OrderList({ order, onChange }: { order: ReadonlyArray<OrderedGroup>; onChange: (order: OrderedGroup[]) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const [lifted, setLifted] = useState<{ readonly id: OrderedGroup; readonly at: number } | null>(null);
  const shown = lifted === null ? order : (() => {
    const rest = order.filter(id => id !== lifted.id);
    return [...rest.slice(0, lifted.at), lifted.id, ...rest.slice(lifted.at)];
  })();
  const indexAt = (y: number): number => {
    const rows = [...(list.current?.querySelectorAll('.order-row') ?? [])];
    const index = rows.findIndex(row => y < row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2);
    return index === -1 ? rows.length - 1 : index;
  };
  return (
    <div ref={list} class="order-list">
      {shown.map(id => (
        <div
          key={id}
          class={`row order-row${lifted?.id === id ? ' lifted' : ''}`}
          onPointerDown={event =>
            press(event, {
              onLongPress: () => {
                call({ type: 'haptic', kind: 'pick' });
                setLifted({ id, at: order.indexOf(id) });
              },
              onDragStart: () => undefined,
              onDragMove: now => setLifted(current => (current === null ? null : { ...current, at: indexAt(now.y) })),
              onDragEnd: (_now, cancelled) => {
                setLifted(current => {
                  if (current !== null && !cancelled) {
                    const rest = order.filter(entry => entry !== current.id);
                    onChange([...rest.slice(0, current.at), current.id, ...rest.slice(current.at)]);
                    call({ type: 'haptic', kind: 'drop' });
                  }
                  return null;
                });
              },
              onRelease: () => setLifted(null),
            })
          }
        >
          <span class="row-label">{ORDERED_GROUPS.find(group => group.id === id)?.label}</span>
          <span class="drag-handle" aria-hidden="true">
            ≡
          </span>
        </div>
      ))}
    </div>
  );
}

/** Apps in a list with ✕ to take one out. */
function AppChips({ packages, apps, onRemove }: { packages: ReadonlyArray<string>; apps: ReadonlyMap<string, AppEntry>; onRemove: (packageName: string) => void }) {
  if (packages.length === 0) {
    return null;
  }
  return (
    <div class="settings-apps">
      {packages.map(packageName => (
        <button key={packageName} class="search-chip" aria-label={`Allow ${apps.get(packageName)?.label ?? packageName} again`} onPointerDown={tap(() => onRemove(packageName))}>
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
  bottom,
  permissions,
  onClose,
}: {
  settings: SearchSettings;
  apps: ReadonlyArray<AppEntry>;
  bottom: number;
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
        bottom={bottom}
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
    <Sheet title="Search settings" bottom={bottom} onClose={onClose}>
      <h3>Sources</h3>
      {SEARCH_SOURCES.map(source => (
        <Toggle
          key={source.id}
          label={source.label}
          value={!settings.off.has(source.id)}
          onChange={on => {
            const off = new Set(settings.off);
            if (on) {
              off.delete(source.id);
            } else {
              off.add(source.id);
            }
            save({ ...settings, off });
          }}
        />
      ))}
      {permissions.map(permission => (
        <button key={permission.label} class="sheet-button" onPointerDown={tap(permission.run)}>
          {permission.label}
        </button>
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
          onChange={on => {
            const shown = new Set(settings.contactDetails);
            if (on) {
              shown.add(choice.id);
            } else {
              shown.delete(choice.id);
            }
            save({ ...settings, contactDetails: shown });
          }}
        />
      ))}
      <Toggle label="App buttons (WhatsApp, Telegram…)" value={settings.contactApps} onChange={contactApps => save({ ...settings, contactApps })} />

      <h3>Web search</h3>
      <Pick
        label="Engine"
        options={[...ENGINES.map(entry => ({ id: entry.id, label: entry.label })), { id: 'custom' as const, label: 'Custom' }]}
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
          { id: 'anywhere', label: 'Anywhere' },
          { id: 'start', label: 'Word starts' },
        ]}
        value={settings.match}
        onChange={match => save({ ...settings, match })}
      />

      <h3>Apps for actions</h3>
      {HANDLER_KINDS.map(kind => {
        const chosen = settings.handlers.defaults[kind.id];
        return (
          <div key={kind.id} class="handler-kind">
            <div class="row" role="button" aria-label={`App for ${kind.label}`} onPointerDown={tap(() => setPicker({ kind: 'default', handler: kind.id }))}>
              <span class="row-label">{kind.label}</span>
              <span class="row-value">{chosen === undefined ? 'Android default' : label(chosen)}</span>
            </div>
            {chosen !== undefined && (
              <button class="row-button" onPointerDown={tap(() => save(withDefault(settings, kind.id, null)))}>
                Use Android default
              </button>
            )}
            <AppChips packages={settings.handlers.blocked[kind.id] ?? []} apps={byName} onRemove={app => save(withAllowed(settings, kind.id, app))} />
            <button class="row-button" onPointerDown={tap(() => setPicker({ kind: 'block', handler: kind.id }))}>
              Never use an app for {kind.label.toLocaleLowerCase()}…
            </button>
          </div>
        );
      })}

      <h3>Hidden from search</h3>
      <p class="row-detail">These apps show in no row and no button, and never open a search result.</p>
      <AppChips packages={settings.handlers.hidden} apps={byName} onRemove={app => save(withAllowed(settings, null, app))} />
      <button class="row-button" onPointerDown={tap(() => setPicker({ kind: 'hide' }))}>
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
              options={[{ id: 'none', label: 'None' }, ...SWIPE_TYPES[type].actions.map(action => ({ id: action as string, label: SWIPE_ACTION_NAMES[action as SwipeAction] }))]}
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
