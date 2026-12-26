import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';

import { AlertBanner } from '@/components/alert-banner';
import { AlertProvider } from '@/lib/alerts';
import { trackScreen } from '@/lib/analytics';
import { SessionProvider, useSession } from '@/lib/session';
import { useTheme } from '@/lib/theme';

void SplashScreen.preventAutoHideAsync();

function Navigator() {
  const { session, ready } = useSession();
  const theme = useTheme();
  useEffect(() => { if (ready) SplashScreen.hide(); }, [ready]);
  // The route pattern, such as listing/[id], so item and chat IDs are never sent.
  const screen = useSegments().join('/') || 'index';
  useEffect(() => { if (ready) trackScreen(screen); }, [ready, screen]);
  if (!ready) return null;
  return (
    <Stack screenOptions={{ headerTintColor: theme.text, headerBackButtonDisplayMode: 'minimal', headerShadowVisible: false, headerStyle: { backgroundColor: theme.bg }, contentStyle: { backgroundColor: theme.bg } }}>
      <Stack.Protected guard={!!session}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="listing/[id]" options={{ title: '' }} />
        <Stack.Screen name="chat/[id]" options={{ title: '' }} />
        <Stack.Screen name="assistant" options={{ title: 'Assistant' }} />
        <Stack.Screen name="alerts" options={{ title: 'Alerts' }} />
      </Stack.Protected>
      <Stack.Protected guard={!session}>
        <Stack.Screen name="sign-in" options={{ headerShown: false }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  const theme = useTheme();
  const base = useColorScheme() === 'dark' ? DarkTheme : DefaultTheme;
  const colors = { ...base.colors, background: theme.bg, card: theme.bg, text: theme.text, border: theme.line, primary: theme.accent };
  return (
    <ThemeProvider value={{ ...base, colors }}>
      <SessionProvider><AlertProvider><Navigator /><AlertBanner /></AlertProvider></SessionProvider>
    </ThemeProvider>
  );
}
