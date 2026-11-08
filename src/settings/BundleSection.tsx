import React from 'react';
import { describeBundle } from '../bundleStatus';
import { checkLauncherBundleAgain, useLauncherBundle } from '../launcherBundle';
import { Button, Row, Section } from './controls';

/** Settings > Launcher pages: where the grid, the app list and search load from, and why a bundle was refused (R39). */
export function BundleSection({ address }: { address: string | undefined }) {
  const state = useLauncherBundle();
  return (
    <Section
      title="Launcher pages"
      hint="A signed bundle updates the grid, the app list and search without a new app. The layout names its address (settings.launcherBundle). Florb loads only a bundle with Florb's signature that was built for this app version and is not older than the last bundle that it took."
    >
      <Row label="Bundle address" detail={address ?? 'None in the layout'} />
      <Row label="Status" detail={describeBundle(state)} />
      {address !== undefined && <Button label="Check the bundle again" onPress={checkLauncherBundleAgain} />}
    </Section>
  );
}
