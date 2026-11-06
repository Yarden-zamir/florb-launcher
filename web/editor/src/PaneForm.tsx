/** Edits one pane: its name, address, hosts and flags. The server checks the result with `validateConfig` (RC2). */
import { defaultAppHosts, hostMatches, httpsHost, launcherPaneKind, type Config, type PaneSpec } from '../../../src/config';
import { putPane, removePane } from './layout';
import { Button, Field, SectionLabel, Switch } from './ui';

function hostList(text: string): string[] {
  return [...new Set(text.split(',').map(host => host.trim().toLowerCase()).filter(host => host !== ''))];
}

/** A new start address keeps its pages in the pane: like the phone's pane editor, add the site's whole domain when no listed host matches. */
function withAddress(pane: PaneSpec, url: string): PaneSpec {
  const host = httpsHost(url);
  const appHosts = host === null || pane.appHosts.some(pattern => hostMatches(host, pattern)) ? pane.appHosts : [...new Set([...defaultAppHosts(host), ...pane.appHosts])];
  return { ...pane, url: url.trim(), appHosts };
}

export function PaneForm({ pane, edit, onRemoved }: { pane: PaneSpec; edit: (change: (config: Config) => Config | null) => void; onRemoved: () => void }) {
  const bundled = launcherPaneKind(pane) !== null;
  const home = pane.at.x === 0 && pane.at.y === 0;
  const set = (next: PaneSpec) => edit(config => putPane(config, next));

  return (
    <div class="panel-body">
      <SectionLabel>Pane at {pane.at.x}, {pane.at.y}</SectionLabel>
      <Field label="Name" tip="The name in the settings and the page map." value={pane.label} onCommit={label => set({ ...pane, label: label.trim() })} />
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
