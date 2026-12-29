import { onTap } from '../press';
import { dismiss, useLauncher, useNotices } from '../store';

/** Short messages at the bottom of the page, for example "Removed · Undo". */
export function Notices({ above = 0 }: { above?: number }) {
  const notices = useNotices();
  const { insets } = useLauncher();
  return (
    <div class="notices" role="status" style={{ bottom: `${insets.bottom + insets.dots + insets.ime + 16 + above}px` }}>
      {notices.map(notice => (
        <div key={notice.id} class="notice" onPointerDown={onTap(() => dismiss(notice.id))}>
          <span dir="auto">{notice.text}</span>
          {notice.action !== undefined && (
            <button
              onPointerDown={onTap(() => {
                dismiss(notice.id);
                notice.action?.run();
              })}
            >
              {notice.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
