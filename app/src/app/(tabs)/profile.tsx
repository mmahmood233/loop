import { useState } from 'react';
import { Alert, StyleSheet, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ListingGrid } from '@/components/listing-grid';
import { Button, Chip, Loading, Notice, Row, T } from '@/components/ui';
import { setConsent, useConsent } from '@/lib/analytics';
import { clearViews, deleteAccount, favouriteListings, getProfile, myListings } from '@/lib/api';
import { errorText } from '@/lib/format';
import { useSession, useUserId } from '@/lib/session';
import { supabase } from '@/lib/supabase';
import { GUTTER } from '@/lib/theme';
import { useLoad } from '@/lib/use-load';

export default function Profile() {
  const userId = useUserId();
  const { session } = useSession();
  const [tab, setTab] = useState<'selling' | 'saved'>('selling');
  const [busy, setBusy] = useState(false);
  const consent = useConsent();
  const profile = useLoad(() => getProfile(userId), userId);
  const list = useLoad(() => (tab === 'selling' ? myListings(userId) : favouriteListings()), `${userId}:${tab}`);

  const forget = () =>
    Alert.alert('Clear viewed items?', 'Your feed will stop using items you opened. Saved items still count.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', onPress: () => { clearViews().catch((e) => Alert.alert('That didn’t work', errorText(e))); } },
    ]);
  const confirmDelete = () =>
    Alert.alert('Delete your account?', 'Your listings, messages and offers will be permanently deleted.', [
      { text: 'Keep account', style: 'cancel' },
      { text: 'Delete account', style: 'destructive', onPress: async () => {
        setBusy(true);
        try { await deleteAccount(userId); } catch (e) { Alert.alert('Account not deleted', errorText(e)); setBusy(false); }
      } },
    ]);

  return (
    <SafeAreaView edges={['top']} style={styles.fill}>
      <ListingGrid
        listings={list.data ?? []}
        header={
          <View style={styles.header}>
            <T v="display" numberOfLines={1}>{profile.data?.display_name ?? ' '}</T>
            <T tone="muted">{session?.user.email}</T>
            <Row>
              <Button kind="secondary" title="Sign out" onPress={() => supabase.auth.signOut({ scope: 'local' })} disabled={busy} style={styles.fill} />
              <Button kind="danger" title="Delete account" onPress={confirmDelete} busy={busy} style={styles.fill} />
            </Row>
            <Row>
              <T style={styles.fill}>Share anonymous usage data</T>
              <Switch accessibilityLabel="Share anonymous usage data" value={consent === 'yes'} onValueChange={(on) => void setConsent(on)} />
            </Row>
            <Button kind="secondary" title="Clear viewed items" onPress={forget} disabled={busy} />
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

const styles = StyleSheet.create({ fill: { flex: 1 }, header: { padding: GUTTER, paddingTop: 8, paddingBottom: 0, gap: 10 }, tabs: { marginTop: 10 } });
