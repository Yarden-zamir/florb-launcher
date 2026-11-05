import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export type NativeWebApp = {
  id: string;
  label: string;
  url: string;
  appHosts: string[];
  signInHosts: string[];
  themeColor: string;
};

export interface Spec extends TurboModule {
  /** Opens the web app in its own Android task. Rejects when the app definition is not valid. */
  open(app: NativeWebApp): Promise<void>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('WebApps');
