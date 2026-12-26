import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Switch, View } from 'react-native';

import { Button, Row, T } from '@/components/ui';
import { setConsent, useConsent } from '@/lib/analytics';
import { clearViews, deleteAccount } from '@/lib/api';
import { errorText } from '@/lib/format';
import { pushIsOn, turnOffPush, turnOnPush } from '@/lib/push';
import { useUserId } from '@/lib/session';
import { supabase } from '@/lib/supabase';
import { GUTTER } from '@/lib/theme';
import { feedChanged } from '@/lib/use-listings';
import { useLoad } from '@/lib/use-load';

export default function Settings() {
  const userId = useUserId();
  const consent = useConsent();
  const push = useLoad(pushIsOn, userId);
  const [busy, setBusy] = useState(false);

  async function run(task: () => Promise<unknown>, failed: string) {
    setBusy(true);
    try { await task(); } catch (e) { Alert.alert(failed, errorText(e)); }
    setBusy(false);
  }
  const setPush = (on: boolean) => run(async () => {
    const result = on ? await turnOnPush() : await turnOffPush();
    await push.reload();
    if (result === 'denied') Alert.alert('Notifications are off', 'Allow notifications for Loop in your phone’s Settings, then try again.');
    if (result === 'unavailable') Alert.alert('Not available yet', 'This test version can’t receive notifications while it’s closed. Alerts still appear inside the app.');
  }, 'Notifications not changed');
  // Unlink the phone first, so the next person to sign in here doesn't get these notifications.
  const signOut = () => run(async () => { await turnOffPush().catch(() => {}); await supabase.auth.signOut({ scope: 'local' }); }, 'Not signed out');
  const forget = () =>
    Alert.alert('Clear viewed items?', 'Your feed will stop using items you opened. Saved items still count.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', onPress: () => run(async () => { await clearViews(); feedChanged(); }, 'Viewed items not cleared') },
    ]);
  const confirmDelete = () =>
    Alert.alert('Delete your account?', 'Your listings, messages and offers will be permanently deleted.', [
      { text: 'Keep account', style: 'cancel' },
      { text: 'Delete account', style: 'destructive', onPress: () => run(() => deleteAccount(userId), 'Account not deleted') },
    ]);

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Row>
        <View style={styles.fill}><T>Notifications</T><T v="small" tone="muted">Messages, offers and new matches</T></View>
        <Switch accessibilityLabel="Notifications" value={!!push.data} disabled={busy} onValueChange={setPush} />
      </Row>
      <Row>
        <View style={styles.fill}><T>Share anonymous usage data</T><T v="small" tone="muted">Helps improve Loop. Never includes messages or searches.</T></View>
        <Switch accessibilityLabel="Share anonymous usage data" value={consent === 'yes'} onValueChange={(on) => void setConsent(on)} />
      </Row>
      <Button kind="secondary" title="Clear viewed items" onPress={forget} disabled={busy} style={styles.gap} />
      <Button kind="secondary" title="Blocked people" onPress={() => router.push('/blocked')} disabled={busy} />
      <Button kind="secondary" title="Sign out" onPress={signOut} disabled={busy} />
      <Button kind="danger" title="Delete account" onPress={confirmDelete} disabled={busy} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 }, content: { padding: GUTTER, gap: 14 }, gap: { marginTop: 14 } });
