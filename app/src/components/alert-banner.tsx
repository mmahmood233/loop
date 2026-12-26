import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet } from 'react-native';
import Animated, { FadeInUp, FadeOutUp, ReduceMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAlerts } from '@/lib/alerts';
import { GUTTER, RADIUS, useTheme } from '@/lib/theme';
import { AlertRow, alertText } from './alert-row';

/** Slides in over any screen when an alert arrives while the app is open. */
export function AlertBanner() {
  const { latest, dismiss } = useAlerts();
  const theme = useTheme();
  const { top } = useSafeAreaInsets();
  useEffect(() => {
    if (!latest) return;
    const { title, body } = alertText(latest);
    AccessibilityInfo.announceForAccessibility(`${title}. ${body}`);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const timer = setTimeout(dismiss, 6000);
    return () => clearTimeout(timer);
    // A new alert restarts the timer; `dismiss` changes on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latest]);
  if (!latest) return null;
  const open = () => {
    dismiss();
    if (latest.listing) router.push({ pathname: '/listing/[id]', params: { id: latest.listing.id } });
    else router.push('/alerts');
  };
  return (
    <Animated.View key={latest.id + latest.item_count} entering={FadeInUp.duration(260).reduceMotion(ReduceMotion.System)} exiting={FadeOutUp.duration(180).reduceMotion(ReduceMotion.System)} style={[styles.place, { top: top + 4 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${alertText(latest).title}. ${alertText(latest).body}`} onPress={open} style={({ pressed }) => [styles.card, { backgroundColor: theme.bg, borderColor: theme.line, opacity: pressed ? 0.85 : 1 }]}>
        <AlertRow alert={latest} />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  place: { position: 'absolute', left: GUTTER, right: GUTTER, zIndex: 10 },
  card: { borderRadius: RADIUS + 4, borderWidth: StyleSheet.hairlineWidth, padding: 12, boxShadow: '0 6px 24px rgba(0,0,0,0.18)' },
});
