import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Avatar } from '@/components/avatar';
import { ListingGrid } from '@/components/listing-grid';
import { Button, Chip, Loading, Notice, Row, T } from '@/components/ui';
import { favouriteListings, getProfile, isReviewer, myListings } from '@/lib/api';
import { useSession, useUserId } from '@/lib/session';
import { GUTTER } from '@/lib/theme';
import { useLoad } from '@/lib/use-load';

export default function Profile() {
  const userId = useUserId();
  const { session } = useSession();
  const [tab, setTab] = useState<'selling' | 'saved'>('selling');
  const profile = useLoad(() => getProfile(userId), userId);
  const reviewer = useLoad(() => isReviewer().catch(() => false), userId);
  const list = useLoad(() => (tab === 'selling' ? myListings(userId) : favouriteListings()), `${userId}:${tab}`);

  return (
    <SafeAreaView edges={['top']} style={styles.fill}>
      <ListingGrid
        listings={list.data ?? []}
        header={
          <View style={styles.header}>
            <Row style={styles.person}>
              <Avatar name={profile.data?.display_name ?? ' '} path={profile.data?.avatar_path} size={72} />
              <View style={styles.fill}>
                <T v="title" numberOfLines={1}>{profile.data?.display_name ?? ' '}</T>
                <T v="small" tone="muted" numberOfLines={1}>{session?.user.email}</T>
              </View>
            </Row>
            <Row>
              <Button kind="secondary" title="Edit profile" onPress={() => router.push('/edit-profile')} style={styles.fill} />
              <Button kind="secondary" title="Settings" onPress={() => router.push('/settings')} style={styles.fill} />
            </Row>
            {reviewer.data ? <Button kind="secondary" title="Review items" onPress={() => router.push('/review')} /> : null}
            <Row style={styles.tabs}>
              <Chip title="Selling" selected={tab === 'selling'} onPress={() => setTab('selling')} />
              <Chip title="Saved" selected={tab === 'saved'} onPress={() => setTab('saved')} />
            </Row>
          </View>
        }
        empty={list.error ? <Notice title="Couldn’t load items" body={list.error} action="Try again" onAction={list.reload} /> : !list.data ? <Loading /> : tab === 'selling' ? <Notice title="Nothing for sale yet" body="Items you list will appear here." /> : <Notice title="No saved items" body="Save items you like and find them here." />}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 }, header: { padding: GUTTER, paddingTop: 8, paddingBottom: 0, gap: 10 }, person: { gap: 14, marginBottom: 6 }, tabs: { marginTop: 10 } });
