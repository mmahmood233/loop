import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Avatar } from '@/components/avatar';
import { ListingCard } from '@/components/listing-grid';
import { hasRange, range, usePriceEstimate } from '@/components/price-card';
import { Button, Loading, Notice, Row, T } from '@/components/ui';
import { track } from '@/lib/analytics';
import { addPhoto, answerTip, blockUser, deleteListing, dismissPhotoTip, getListing, isFavourite, listingCheck, openPhotoTip, openTip, photoUrl, recordView, report, setFavourite, setListingStatus, similarListings, startConversation } from '@/lib/api';
import { errorText, holdReason, label, money, photoTip, statusLabel } from '@/lib/format';
import { askPhotoSource, pickPhotos } from '@/lib/photos';
import { useUserId } from '@/lib/session';
import { GUTTER, RADIUS, useTheme } from '@/lib/theme';
import { feedChanged } from '@/lib/use-listings';
import { useLoad } from '@/lib/use-load';

export default function ListingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const userId = useUserId();
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const [busy, setBusy] = useState(false);
  const { data, error, reload } = useLoad(async () => {
    const [listing, saved, check, tip, photos] = await Promise.all([getListing(id), isFavourite(id), listingCheck(id), openTip(id), openPhotoTip(id)]);
    return { listing, saved, check, tip, photos };
  }, id);
  // Extras: the page works without them.
  const similar = useLoad(() => similarListings(id).catch(() => []), id);

  const item = data?.listing;
  const checking = item?.status === 'checking';
  useEffect(() => {
    if (!checking) return;
    const timer = setInterval(() => void reload(), 2000);
    return () => clearInterval(timer);
  }, [checking, reload]);
  const viewed = item && item.seller_id !== userId ? item.id : null;
  useEffect(() => { if (viewed) recordView(viewed).catch(() => {}); }, [viewed]);
  const { estimate } = usePriceEstimate(item ? { title: item.title, category: item.category, brand: item.brand, size: item.size, condition: item.condition } : null);

  if (!data) return error ? <Notice title="Couldn’t load this item" body={error} action="Try again" onAction={reload} /> : <Loading />;
  const { listing, saved, check, tip, photos } = data;
  if (!listing) return <Notice title="Item not available" body="It may have been removed." action="Go back" onAction={() => router.back()} />;

  const mine = listing.seller_id === userId;
  async function run(task: () => Promise<unknown>) {
    setBusy(true);
    try { await task(); } catch (e) { Alert.alert('That didn’t work', errorText(e)); }
    setBusy(false);
  }
  const message = () => run(async () => router.push({ pathname: '/chat/[id]', params: { id: await startConversation(listing.id) } }));
  const toggleSave = () => run(async () => { await setFavourite(listing.id, !saved); if (!saved) track('item_saved', { category: listing.category }); void Haptics.selectionAsync(); await reload(); });
  const status = (s: 'active' | 'sold') => run(async () => { await setListingStatus(listing.id, s); if (s === 'sold') track('item_sold', { category: listing.category }); await reload(); });
  const answer = (use: boolean) => run(async () => { if (!tip) return; try { await answerTip(tip.id, use); track('price_tip_answered', { used: use }); } finally { await reload(); } });
  // A dark or blurry first photo gets swapped. Otherwise the new one is added.
  const swap = !!photos?.reasons.some((r) => r !== 'few_photos');
  const newPhoto = async () => {
    const source = await askPhotoSource(swap ? 'Replace the first photo' : 'Add a photo');
    if (!source) return;
    await run(async () => {
      const [uri] = await pickPhotos(source === 'camera');
      if (!uri) return;
      await addPhoto(userId, listing.id, uri, swap);
      if (photos) track('photo_tip_answered', { used: true });
      await reload();
    });
  };
  const keepPhotos = () => run(async () => { if (!photos) return; await dismissPhotoTip(photos.id); track('photo_tip_answered', { used: false }); await reload(); });
  const sold = () => Alert.alert('Mark as sold?', 'Buyers won’t be able to see it any more. You can’t undo this.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Mark as sold', onPress: () => status('sold') },
  ]);
  const remove = () => Alert.alert('Delete this listing?', 'Its photos and conversations will be deleted too.', [
    { text: 'Keep listing', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => run(async () => { await deleteListing(listing); router.back(); }) },
  ]);
  const sendReport = (reason: string) => run(async () => { await report({ listing_id: listing.id, reported_user_id: listing.seller_id }, reason); Alert.alert('Report sent', 'Thanks for telling us.'); });
  const safety = () => Alert.alert('Report or block', undefined, [
    { text: 'Report as a scam', onPress: () => sendReport('scam') },
    { text: 'Report as fake or prohibited', onPress: () => sendReport('prohibited') },
    { text: 'Block this seller', style: 'destructive', onPress: () => run(async () => { await blockUser(listing.seller_id); feedChanged(); router.back(); }) },
    { text: 'Cancel', style: 'cancel' },
  ]);

  const facts = [['Condition', label(listing.condition)], ['Size', listing.size], ['Brand', listing.brand], ['Colour', listing.colour && label(listing.colour)], ['Category', label(listing.category)]].filter(([, v]) => v);

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: '' }} />
      <ScrollView contentContainerStyle={styles.scroll}>
        <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={listing.photos.length > 1}>
          {listing.photos.map((p, i) => <Image key={p.path} source={photoUrl(p.path)} accessibilityLabel={`${listing.title}, photo ${i + 1} of ${listing.photos.length}`} style={{ width, height: Math.min(width * 1.2, 620), backgroundColor: theme.surface }} contentFit="cover" />)}
        </ScrollView>
        <View style={styles.body}>
          <T v="display">{money(listing.price_cents)}</T>
          <T v="title">{listing.title}</T>
          {hasRange(estimate) ? <T tone="muted">Similar items are usually listed for {range(estimate)}.</T> : null}
          {listing.status !== 'active' ? <T v="heading" tone="accent">{statusLabel(listing.status, check?.checked_by)}</T> : null}
          {checking ? <T accessibilityLiveRegion="polite">We’re checking your item. It usually goes live within a minute.</T> : null}
          {listing.status === 'held' && mine && check?.checked_by === 'person' ? <T>We reviewed this item and couldn’t approve it, because {holdReason(check.reasons)}. You can delete it.</T> : null}
          {listing.status === 'held' && mine && check?.checked_by !== 'person' ? <T>Only you can see this item, because {holdReason(check?.reasons ?? [])}. If that’s right, delete it. If not, there’s nothing to do while we review it.</T> : null}
          {!mine && check?.result === 'warn' ? <T style={[styles.card, { backgroundColor: theme.surface }]}>This price is far below similar items. Ask questions first, and keep chat and payment in Loop.</T> : null}
          {mine && tip && listing.status === 'active' ? (
            <View style={[styles.card, { backgroundColor: theme.surface }]}>
              <T v="heading">Try {money(tip.suggested_cents)}?</T>
              <T>This hasn’t sold in two weeks. {tip.usual_cents ? `Similar items are usually listed for about ${money(tip.usual_cents)}.` : 'A lower price could help.'}</T>
              <Row>
                <Button kind="secondary" title="Keep" accessibilityLabel="Keep price" onPress={() => answer(false)} disabled={busy} style={[styles.fill, { backgroundColor: theme.bg }]} />
                <Button title={`Lower to ${money(tip.suggested_cents)}`} onPress={() => answer(true)} disabled={busy} style={styles.wide} />
              </Row>
            </View>
          ) : null}
          {mine && photos && listing.status === 'active' ? (
            <View style={[styles.card, { backgroundColor: theme.surface }]}>
              <T v="heading">Better photos could help</T>
              {photos.reasons.map((r) => <T key={r}>{photoTip(r)}</T>)}
              <Row>
                <Button kind="secondary" title="Not now" onPress={keepPhotos} disabled={busy} style={[styles.fill, { backgroundColor: theme.bg }]} />
                <Button title={swap ? 'Replace photo' : 'Add photo'} onPress={newPhoto} busy={busy} style={styles.fill} />
              </Row>
            </View>
          ) : mine && listing.status === 'active' && listing.photos.length < 4 ? <Button kind="secondary" title="Add photo" onPress={newPhoto} disabled={busy} /> : null}
          {listing.is_demo ? <T v="small" tone="muted">Demo item. Not really for sale.</T> : null}
          <View style={[styles.facts, { borderColor: theme.line }]}>
            {facts.map(([k, v]) => <Row key={k} style={styles.fact}><T tone="muted">{k}</T><T style={styles.value}>{v}</T></Row>)}
          </View>
          {listing.description ? <T selectable>{listing.description}</T> : null}
          {!mine ? <Row style={styles.seller}><Avatar name={listing.seller?.display_name ?? ' '} path={listing.seller?.avatar_path} /><T tone="muted" style={styles.fill}>Sold by {listing.seller?.display_name ?? 'a member'}</T><Button kind="secondary" title="Report or block" onPress={safety} disabled={busy} /></Row> : null}
        </View>
        {similar.data?.length ? (
          <View style={styles.similar}>
            <T v="title" style={styles.similarTitle}>Similar items</T>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.similarRow}>{similar.data.map((l) => <ListingCard key={l.id} listing={l} width={148} />)}</ScrollView>
          </View>
        ) : null}
      </ScrollView>
      <SafeAreaView edges={['bottom']} style={[styles.footer, { borderColor: theme.line, backgroundColor: theme.bg }]}>
        {mine ? (
          listing.status === 'sold' ? <T tone="muted" style={styles.fill}>You sold this item.</T> : <>
            {listing.status !== 'reserved' ? <Button kind="danger" title="Delete" onPress={remove} disabled={busy} style={styles.fill} /> : <Button kind="secondary" title="Relist" onPress={() => status('active')} disabled={busy} style={styles.fill} />}
            {listing.status === 'active' || listing.status === 'reserved' ? <Button title="Mark as sold" onPress={sold} busy={busy} style={styles.fill} /> : null}
          </>
        ) : <>
          <Button kind="secondary" title={saved ? 'Saved' : 'Save'} accessibilityLabel={saved ? 'Remove from saved' : 'Save item'} onPress={toggleSave} disabled={busy} style={styles.fill} />
          <Button title="Message seller" onPress={message} busy={busy} disabled={listing.status !== 'active'} style={styles.wide} />
        </>}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  wide: { flex: 2 },
  scroll: { paddingBottom: 24 },
  body: { padding: GUTTER, gap: 10 },
  card: { borderRadius: RADIUS, padding: 16, gap: 10, overflow: 'hidden' },
  similar: { gap: 12, paddingTop: 12 },
  similarTitle: { paddingHorizontal: GUTTER },
  similarRow: { gap: 12, paddingHorizontal: GUTTER },
  facts: { borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 10, marginVertical: 8, gap: 8 },
  fact: { justifyContent: 'space-between' },
  value: { fontWeight: '600', flexShrink: 1 },
  seller: { marginTop: 12 },
  footer: { flexDirection: 'row', gap: 10, paddingHorizontal: GUTTER, paddingTop: 10, paddingBottom: 10, borderTopWidth: StyleSheet.hairlineWidth },
});
