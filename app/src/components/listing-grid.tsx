import { Image } from 'expo-image';
import { Link } from 'expo-router';
import type { ReactElement } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, useWindowDimensions, View } from 'react-native';

import { photoUrl } from '@/lib/api';
import { label, money, statusLabel } from '@/lib/format';
import { GUTTER, RADIUS, useTheme } from '@/lib/theme';
import type { Listing } from '@/lib/types';
import { T } from './ui';

export function ListingCard({ listing, width }: { listing: Listing; width: number }) {
  const theme = useTheme();
  const photo = listing.photos[0];
  const detail = [listing.brand, listing.size].filter(Boolean).join(' · ') || label(listing.condition);
  return (
    <Link href={{ pathname: '/listing/[id]', params: { id: listing.id } }} asChild>
      <Pressable accessibilityRole="link" accessibilityLabel={`${listing.title}, ${money(listing.price_cents)}, ${detail}${listing.status === 'active' ? '' : `, ${statusLabel(listing.status)}`}`} style={{ width }}>
        <View style={[styles.photo, { backgroundColor: theme.surface }]}>
          {photo ? <Image source={photoUrl(photo.path)} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} recyclingKey={listing.id} /> : null}
          {listing.status !== 'active' ? (
            <View style={[styles.badge, { backgroundColor: theme.scrim }]}><T v="small" style={styles.bold}>{statusLabel(listing.status)}</T></View>
          ) : null}
        </View>
        <T v="heading" accessibilityRole="none" style={styles.price}>{money(listing.price_cents)}</T>
        <T v="small" numberOfLines={1}>{listing.title}</T>
        <T v="small" tone="muted" numberOfLines={1}>{detail}</T>
      </Pressable>
    </Link>
  );
}

type Props = { listings: Listing[]; header?: ReactElement; empty?: ReactElement; refreshing?: boolean; onRefresh?: () => void; onEnd?: () => void };
export function ListingGrid({ listings, header, empty, refreshing = false, onRefresh, onEnd }: Props) {
  const { width } = useWindowDimensions();
  const columns = width >= 700 ? 4 : 2;
  const card = (width - GUTTER * 2 - 12 * (columns - 1)) / columns;
  return (
    <FlatList
      key={columns}
      data={listings}
      numColumns={columns}
      keyExtractor={(l) => l.id}
      renderItem={({ item }) => <ListingCard listing={item} width={card} />}
      columnWrapperStyle={styles.columns}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      onEndReached={onEnd}
      onEndReachedThreshold={0.6}
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} /> : undefined}
    />
  );
}

const styles = StyleSheet.create({
  photo: { aspectRatio: 4 / 5, borderRadius: RADIUS, overflow: 'hidden' },
  badge: { position: 'absolute', left: 8, bottom: 8, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  bold: { fontWeight: '700' },
  price: { marginTop: 8 },
  columns: { gap: 12, paddingHorizontal: GUTTER },
  content: { gap: 22, paddingBottom: 120, flexGrow: 1 },
});
