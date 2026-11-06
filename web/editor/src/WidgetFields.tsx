/** The fields of a widget (README R38), for a widget pane and a widget tile. */
import { useState } from 'preact/hooks';
import { WIDGET_LIMITS, isWidgetHost, type Widget } from '../../launcher/src/widget';
import { CodeField, Field } from './ui';

function hostList(text: string): string[] {
  return [...new Set(text.split(',').map(host => host.trim().toLowerCase()).filter(host => host !== ''))];
}

export function WidgetFields({ widget, onChange }: { widget: Widget; onChange: (widget: Widget) => void }) {
  // A host list that did not save stays in the field, marked, until it is fixed.
  const [badHosts, setBadHosts] = useState(false);
  return (
    <>
      <CodeField
        label="HTML"
        tip="The whole page, with its CSS and scripts inline. It gets no launcher bridge and none of the phone's data (R38)."
        value={widget.html}
        limit={WIDGET_LIMITS.html}
        onCommit={html => onChange({ ...widget, html })}
      />
      <Field
        label="Hosts that it can load from"
        tip={`Host names, comma separated, at most ${WIDGET_LIMITS.hosts}. *.example.com covers every subdomain. Empty: no network. A list with a bad host does not save.`}
        value={widget.hosts.join(', ')}
        mono
        invalid={badHosts}
        onCommit={text => {
          const hosts = hostList(text);
          const ok = hosts.every(isWidgetHost) && hosts.length <= WIDGET_LIMITS.hosts;
          setBadHosts(!ok);
          if (ok) {
            onChange({ ...widget, hosts });
          }
        }}
      />
    </>
  );
}
