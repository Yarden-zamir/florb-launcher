import { useEffect, useState } from 'preact/hooks';
import { onTap } from '../press';
import type { Section } from '../profiles';
import { call } from '../store';

/** Android can take some seconds to stop or start a profile. After this time the button works again in any case. */
const WAIT_MS = 10_000;

/** The header of a profile in the app list, with the button that pauses or locks it (README R90). */
export function ProfileHeader({ section: { profile, title, button } }: { section: Section }) {
  /** The state that the person asked to change, so the button is ready again in the same frame as the new state. */
  const [asked, setAsked] = useState<boolean | null>(null);
  const waiting = asked === profile.paused;
  useEffect(() => setAsked(null), [profile.paused]);
  useEffect(() => {
    if (!waiting) {
      return;
    }
    const timer = setTimeout(() => setAsked(null), WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  const change = () => {
    if (waiting) {
      return;
    }
    setAsked(profile.paused);
    call({ type: 'pauseProfile', profile: profile.id, paused: !profile.paused }).then(done => {
      // Refused, or Android asks for the screen lock first: the person can cancel there.
      if (done !== true) {
        setAsked(null);
      }
    });
  };
  return (
    <div class="drawer-profile" role="group" aria-label={title}>
      <h2>{title}</h2>
      {profile.paused && profile.kind !== 'private' && <span class="drawer-profile-state">Paused</span>}
      {button !== null && (
        <button class="chip" aria-label={`${button} ${title}`} aria-busy={waiting} onPointerDown={onTap(change)}>
          {button}
        </button>
      )}
    </div>
  );
}
