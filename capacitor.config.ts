import type { CapacitorConfig } from '@capacitor/cli';
import { KeyboardResize } from '@capacitor/keyboard';

import brands from './apps/brands.json';

// APP=cs npm run ios:sync — see docs/MULTI-APP.md. Without APP this is SlovakGO.
const app = process.env.APP && process.env.APP !== 'sk' ? process.env.APP as keyof typeof brands : undefined;
if (app && !brands[app]) throw new Error(`Unknown APP "${app}"`);

const config: CapacitorConfig = {
  appId: app ? `sk.slovakgo.${app}` : 'sk.slovakgo.app',
  appName: app ? brands[app].names.en : 'SlovakGO',
  webDir: app ? `dist-native-${app}` : 'dist-native',
  ios: {
    path: app ? `ios-${app}` : 'ios',
    contentInset: 'never',
    backgroundColor: app ? brands[app].colors.hero : '#5a45d6',
    preferredContentMode: 'mobile',
  },
  plugins: {
    // Native HTTP preserves HttpOnly sessions without weakening browser CORS.
    CapacitorHttp: { enabled: true },
    Keyboard: { resize: KeyboardResize.Native, autoBackdropColor: 'dom' },
    LocalNotifications: { presentationOptions: ['badge', 'sound', 'alert'] },
    PushNotifications: { presentationOptions: ['badge', 'sound', 'alert'] },
  },
};

export default config;
