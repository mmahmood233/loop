import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';

import { photoUrl } from '@/lib/api';
import { describeSearch, money } from '@/lib/format';
import { useTheme } from '@/lib/theme';
import type { Alert } from '@/lib/types';
import { T } from './ui';

export function alertText({ kind, item_count, listing, search }: Alert): { title: string; body: string } {
  const item = listing ? `${listing.title}, ${money(listing.price_cents)}` : 'This item is no longer available';
  if (kind === 'price_tip') return { title: 'A price tip for you', body: listing ? `${listing.title} hasn’t sold yet` : item };
  if (kind === 'photo_tip') return { title: 'A photo tip for you', body: listing ? `${listing.title} hasn’t sold yet` : item };
  if (kind === 'listing_approved') return { title: 'Your item is live', body: listing?.title ?? item };
  if (kind === 'listing_rejected') return { title: 'Your item wasn’t approved', body: listing?.title ?? item };
  if (kind === 'listing_held') return { title: 'Your item is under review', body: listing?.title ?? item };
  return { title: item_count > 1 ? `${item_count} new matches` : 'New match', body: search ? `${describeSearch(search)}: ${item}` : item };
}

export function AlertRow({ alert }: { alert: Alert }) {
  const theme = useTheme();
  const { title, body } = alertText(alert);
  const photo = alert.listing?.photos[0];
  return (
    <View style={styles.row}>
      <View style={[styles.photo, { backgroundColor: theme.surface }]}>{photo ? <Image source={photoUrl(photo.path)} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}</View>
      <View style={styles.fill}>
        <T v="heading" accessibilityRole="none" numberOfLines={1}>{title}</T>
        <T v="small" tone="muted" numberOfLines={2}>{body}</T>
      </View>
      {alert.read_at ? null : <View style={[styles.dot, { backgroundColor: theme.accent }]} />}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  fill: { flex: 1 },
  photo: { width: 52, height: 62, borderRadius: 10, overflow: 'hidden' },
  dot: { width: 10, height: 10, borderRadius: 5 },
});
