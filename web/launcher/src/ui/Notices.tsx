import { press } from '../press';
import { dismiss, useLauncher, useNotices } from '../store';

/** Short messages at the bottom of the page, for example "Removed · Undo". */
export function Notices({ above = 0 }: { above?: number }) {
  const notices = useNotices();
  const { insets } = useLauncher();
  if (notices.length === 0) {
    return null;
  }
  return (
    <div class="notices" style={{ bottom: `${insets.bottom + insets.dots + insets.ime + 16 + above}px` }}>
      {notices.map(notice => (
        <div key={notice.id} class="notice" onPointerDown={event => press(event, { onTap: () => dismiss(notice.id) })}>
          <span>{notice.text}</span>
          {notice.action !== undefined && (
            <button
              onPointerDown={event =>
                press(event, {
                  onTap: () => {
                    dismiss(notice.id);
                    notice.action?.run();
                  },
                })
              }
            >
              {notice.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
