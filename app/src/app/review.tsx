import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, View } from 'react-native';

import { Button, Loading, Notice, Row, T } from '@/components/ui';
import { photoUrl, reviewListing, reviewQueue } from '@/lib/api';
import { errorText, money, reviewReason } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { GUTTER, useTheme } from '@/lib/theme';
import type { Review } from '@/lib/types';
import { useLoad } from '@/lib/use-load';

/** For reviewers only. The database refuses everyone else. */
export default function ReviewQueue() {
  const theme = useTheme();
  const { data, error, reload } = useLoad(reviewQueue, useUserId());
  const [busy, setBusy] = useState(false);

  async function decide(id: string, approve: boolean) {
    setBusy(true);
    try { await reviewListing(id, approve); } catch (e) { Alert.alert('Not saved', errorText(e)); }
    await reload();
    setBusy(false);
  }
  const reject = ({ listing, held }: Review) =>
    Alert.alert(held ? 'Reject this item?' : 'Take this item down?', `${listing.title} will stay hidden, and the seller will be told.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: held ? 'Reject' : 'Take down', style: 'destructive', onPress: () => decide(listing.id, false) },
    ]);

  return (
    <FlatList
      data={data ?? []}
      keyExtractor={(r) => r.listing.id}
      contentContainerStyle={styles.content}
      ListEmptyComponent={error ? <Notice title="Couldn’t load the queue" body={error} action="Try again" onAction={reload} /> : data ? <Notice title="Nothing to review" body="Held and reported items show up here." /> : <Loading />}
      renderItem={({ item: r }) => (
        <View style={[styles.card, { borderColor: theme.line }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Open ${r.listing.title}`} onPress={() => router.push({ pathname: '/listing/[id]', params: { id: r.listing.id } })} style={styles.row}>
            <View style={[styles.photo, { backgroundColor: theme.surface }]}>{r.listing.photos[0] ? <Image source={photoUrl(r.listing.photos[0].path)} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}</View>
            <View style={styles.fill}>
              <T v="heading" accessibilityRole="none" numberOfLines={2}>{r.listing.title}</T>
              <T v="small" tone="muted">{money(r.listing.price_cents)}, by {r.listing.seller?.display_name ?? 'a member'}</T>
              <T v="small">{r.held ? 'Hidden until you decide' : 'For sale now'}{r.reports ? `, ${r.reports} ${r.reports === 1 ? 'report' : 'reports'}` : ''}</T>
            </View>
          </Pressable>
          {r.reasons.map((x) => <T key={x} v="small" tone="danger" style={styles.reason}>{reviewReason(x)}</T>)}
          {r.listing.description ? <T v="small" numberOfLines={4}>{r.listing.description}</T> : null}
          <Row>
            <Button kind="danger" title={r.held ? 'Reject' : 'Take down'} onPress={() => reject(r)} disabled={busy} style={styles.fill} />
            <Button title={r.held ? 'Approve' : 'Keep for sale'} onPress={() => decide(r.listing.id, true)} disabled={busy} style={styles.fill} />
          </Row>
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: 48 },
  card: { padding: GUTTER, gap: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', gap: 12 },
  photo: { width: 76, height: 95, borderRadius: 10, overflow: 'hidden' },
  reason: { fontWeight: '600' },
});
