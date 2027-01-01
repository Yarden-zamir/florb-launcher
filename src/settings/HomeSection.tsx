import React, { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { isDefaultHome, openHomeSettings, requestDefaultHome } from '../launcher';
import { messageOf } from '../util';
import { Button, Row, Section, type Notify } from './controls';

/** Settings > Home app: make Florb the Home app, or go back to the old launcher. */
export function HomeSection({ notify }: { notify: Notify }) {
  const [isHome, setIsHome] = useState<boolean | null>(null);
  useEffect(() => {
    const check = () => {
      isDefaultHome().then(setIsHome, () => setIsHome(null));
    };
    check();
    // Android asks in a window of its own: the answer is known when the settings are in front again.
    const subscription = AppState.addEventListener('change', next => next === 'active' && check());
    return () => subscription.remove();
  }, []);
  const failed = (problem: unknown) => notify(`Android did not open its Home app settings: ${messageOf(problem)}. Open Android Settings > Apps > Default apps > Home app.`);
  return (
    <Section title="Home app">
      {isHome === true ? (
        <>
          <Row label="Florb is your Home app" detail="To go back to your old launcher, pick it in Android's Home app settings. Your Florb layout stays." />
          <Button label="Switch back to the original launcher" onPress={() => openHomeSettings().catch(failed)} />
        </>
      ) : (
        <>
          <Row
            label={isHome === null ? 'Android did not say which app is your Home app' : 'Florb is not your Home app'}
            detail="As the Home app, Florb opens with the Home button and can use app shortcuts. You can switch back here at any time."
          />
          <Button label="Make Florb my Home app" primary onPress={() => requestDefaultHome().catch(failed)} />
        </>
      )}
    </Section>
  );
}
