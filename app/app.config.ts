import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

// Firebase turns on only when both files from the Firebase console are here.
const IOS = './GoogleService-Info.plist';
const ANDROID = './google-services.json';
const firebase = [IOS, ANDROID].every((file) => existsSync(join(__dirname, file)));

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: config.name ?? 'Loop',
  slug: config.slug ?? 'loop-marketplace',
  ios: { ...config.ios, ...(firebase ? { googleServicesFile: IOS } : {}) },
  android: { ...config.android, ...(firebase ? { googleServicesFile: ANDROID } : {}) },
  plugins: [
    ...(config.plugins ?? []),
    ...(firebase
      ? ([
          '@react-native-firebase/app',
          ['@react-native-firebase/analytics', { ios: { withoutAdIdSupport: true } }],
          ['expo-build-properties', { ios: { useFrameworks: 'dynamic' } }],
        ] satisfies ExpoConfig['plugins'])
      : []),
  ],
  extra: { ...config.extra, firebase },
});
