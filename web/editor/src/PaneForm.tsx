/** Edits one pane: its name, address, hosts and flags. The server checks the result with `validateConfig` (RC2). */
import { PANE_CODE_LIMIT, defaultAppHosts, hostMatches, httpsHost, isAndroidWidgetPane, isHomePane, isWidgetPane, launcherPaneKind, withCode, type Config, type PaneSpec, type SitePaneSpec } from '../../../src/config';
import { putPane, removePane } from './layout';
import { Button, CodeField, Field, SectionLabel, Switch } from './ui';
import { WidgetFields } from './WidgetFields';

function hostList(text: string): string[] {
  return [...new Set(text.split(',').map(host => host.trim().toLowerCase()).filter(host => host !== ''))];
}

/** A new start address keeps its pages in the pane: like the phone's pane editor, add the site's whole domain when no listed host matches. */
function withAddress(pane: SitePaneSpec, url: string): SitePaneSpec {
  const host = httpsHost(url);
  const appHosts = host === null || pane.appHosts.some(pattern => hostMatches(host, pattern)) ? pane.appHosts : [...new Set([...defaultAppHosts(host), ...pane.appHosts])];
  return { ...pane, url: url.trim(), appHosts };
}

type FormProps = { pane: PaneSpec; edit: (change: (config: Config) => Config | null) => void; onRemoved: () => void };

export function PaneForm({ pane, edit, onRemoved }: FormProps) {
  const home = isHomePane(pane);
  const set = (next: PaneSpec) => edit(config => putPane(config, next));
  return (
    <div class="panel-body">
      <SectionLabel>{pane.at === null ? 'Off-map pane: it opens only from a gesture' : `Pane at ${pane.at.x}, ${pane.at.y}`}</SectionLabel>
      <Field label="Name" tip="The name in the settings and the page map." value={pane.label} onCommit={label => set({ ...pane, label: label.trim() })} />
      {isWidgetPane(pane) ? (
        <WidgetFields widget={pane.widget} onChange={widget => set({ ...pane, widget })} />
      ) : isAndroidWidgetPane(pane) ? (
        <p class="muted">An Android widget pane. Its widgets change only on the phone.</p>
      ) : (
        <SiteFields pane={pane} set={set} />
      )}
      <div class="row-end">
        <Button
          danger
          disabled={home}
          tip={home ? 'Home (0, 0) always needs a pane. Move another pane here first.' : 'Remove this pane from the map. A grid pane also loses its tiles. Undo brings it back.'}
          onClick={() => {
            edit(config => removePane(config, pane.id));
            onRemoved();
          }}
        >
          Remove pane
        </Button>
      </div>
    </div>
  );
}

/** The fields of a website or a bundled launcher pane. */
function SiteFields({ pane, set }: { pane: SitePaneSpec; set: (pane: PaneSpec) => void }) {
  const bundled = launcherPaneKind(pane) !== null;
  return (
    <>
      {bundled ? (
        <p class="muted">
          A bundled launcher pane: <code>{pane.url.split('/').at(-1)}</code>. Its address and hosts are fixed.
        </p>
      ) : (
        <>
          <Field
            label="Address"
            tip="The start page. It must be https and on one of the hosts below."
            value={pane.url}
            mono
            invalid={httpsHost(pane.url) === null}
            onCommit={url => set(withAddress(pane, url))}
          />
          <Field
            label="Pages in this pane"
            tip="Host names, comma separated. *.example.com covers every subdomain. Other links open in the browser."
            value={pane.appHosts.join(', ')}
            mono
            onCommit={text => set({ ...pane, appHosts: hostList(text) })}
          />
          <Field
            label="Sign-in pages"
            tip="Hosts of sign-in pages. They open in the pane with an address bar."
            value={pane.signInHosts.join(', ')}
            mono
            onCommit={text => set({ ...pane, signInHosts: hostList(text) })}
          />
          <Switch label="Desktop site" tip="Ask the site for its desktop layout." checked={pane.desktopMode} onChange={desktopMode => set({ ...pane, desktopMode })} />
          <Switch
            label="Acts as a launcher"
            tip="Only for a site that you trust: its start page gets the installed apps, can open apps and keeps its data in the layout (R20)."
            checked={pane.launcher}
            onChange={launcher => set({ ...pane, launcher })}
          />
          {pane.hiddenElements.length > 0 && (
            <>
              <SectionLabel>Hidden parts</SectionLabel>
              <ul class="plain-list">
                {pane.hiddenElements.map(selector => (
                  <li key={selector}>
                    <code>{selector}</code>
                    <Button tip="Show this part of the site again." onClick={() => set({ ...pane, hiddenElements: pane.hiddenElements.filter(item => item !== selector) })}>
                      Show
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <SectionLabel>Own CSS and script</SectionLabel>
      <CodeField
        label="CSS"
        tip="Added as a style sheet at the start of every page of this pane's site (R35)."
        value={pane.css ?? ''}
        limit={PANE_CODE_LIMIT}
        onCommit={css => set(withCode(pane, css, pane.script ?? ''))}
      />
      <CodeField
        label="Script"
        tip="Runs at the start of every page of this pane's site, before the site's own scripts (R35)."
        value={pane.script ?? ''}
        limit={PANE_CODE_LIMIT}
        onCommit={script => set(withCode(pane, pane.css ?? '', script))}
      />
      <p class="banner warn">
        {bundled
          ? 'The script runs inside this launcher page with all its rights: the apps, the notifications and the layout data.'
          : 'The script runs inside this site with your rights there: it can read what the site shows, act as you and send it anywhere. It gets no launcher bridge.'}{' '}
        Paste only a script that you understand. The phone applies both when the pane loads again.
      </p>
    </>
  );
}
