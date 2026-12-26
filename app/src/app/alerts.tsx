import { router } from 'expo-router';
import { useEffect } from 'react';
import { Alert as Popup, Pressable, ScrollView, StyleSheet } from 'react-native';

import { AlertRow } from '@/components/alert-row';
import { Button, Loading, Notice, Row, T } from '@/components/ui';
import { useAlerts } from '@/lib/alerts';
import { getAlerts, markAlertsRead, removeSearch, savedSearches } from '@/lib/api';
import { describeSearch, errorText } from '@/lib/format';
import { useUserId } from '@/lib/session';
import { GUTTER, useTheme } from '@/lib/theme';
import { useLoad } from '@/lib/use-load';

export default function Alerts() {
  const theme = useTheme();
  const { refresh, dismiss } = useAlerts();
  const { data, error, reload } = useLoad(async () => {
    const [alerts, searches] = await Promise.all([getAlerts(), savedSearches()]);
    await markAlertsRead();
    return { alerts, searches };
  }, useUserId());
  // Opening this page counts as reading everything on it.
  useEffect(() => {
    if (!data) return;
    dismiss();
    void refresh();
    // Both functions only talk to the alert store, so they don't need to retrigger this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  if (!data) return error ? <Notice title="Couldn’t load alerts" body={error} action="Try again" onAction={reload} /> : <Loading />;
  const remove = async (id: string) => {
    try { await removeSearch(id); await reload(); } catch (e) { Popup.alert('Search not removed', errorText(e)); }
  };
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <T v="title">Saved searches</T>
      {data.searches.length ? data.searches.map((s) => (
        <Row key={s.id}>
          <T style={styles.fill}>{describeSearch(s)}</T>
          <Button kind="secondary" title="Remove" accessibilityLabel={`Remove ${describeSearch(s)}`} onPress={() => remove(s.id)} />
        </Row>
      )) : <T tone="muted">Search for something, then tap “Alert me about new matches”.</T>}
      <T v="title" style={styles.second}>Alerts</T>
      {data.alerts.length ? data.alerts.map((a) => (
        <Pressable key={a.id} accessibilityRole="button" disabled={!a.listing} onPress={() => a.listing && router.push({ pathname: '/listing/[id]', params: { id: a.listing.id } })}
          style={({ pressed }) => [styles.alert, { backgroundColor: pressed ? theme.surface : theme.bg }]}>
          <AlertRow alert={a} />
        </Pressable>
      )) : <T tone="muted">Nothing yet. New matches and price tips show up here.</T>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 }, content: { padding: GUTTER, gap: 12, paddingBottom: 48 }, second: { marginTop: 18 }, alert: { marginHorizontal: -GUTTER, paddingHorizontal: GUTTER, paddingVertical: 6 } });
