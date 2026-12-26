import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { estimatePrice } from '@/lib/ai';
import { label, money } from '@/lib/format';
import { RADIUS, useTheme } from '@/lib/theme';
import type { PriceEstimate, PriceInput } from '@/lib/types';
import { Button, T } from './ui';

type State = { for: string; result: PriceEstimate | null };

/** Fetches a price range shortly after the details stop changing. `null` details mean there isn't enough to go on yet. */
export function usePriceEstimate(input: PriceInput | null) {
  const key = input ? JSON.stringify(input) : null;
  const [state, setState] = useState<State | null>(null);
  useEffect(() => {
    if (!key) return;
    let current = true;
    const timer = setTimeout(() => {
      estimatePrice(JSON.parse(key) as PriceInput)
        .then((result) => { if (current) setState({ for: key, result }); })
        .catch(() => { if (current) setState({ for: key, result: null }); });
    }, 600);
    return () => { current = false; clearTimeout(timer); };
  }, [key]);
  if (!key) return { status: 'idle' as const, estimate: null };
  if (state?.for !== key) return { status: 'loading' as const, estimate: state?.result ?? null };
  return { status: state.result ? ('ready' as const) : ('failed' as const), estimate: state.result };
}

export const hasRange = (e: PriceEstimate | null): e is Extract<PriceEstimate, { status: 'estimate' }> => e?.status === 'estimate';

export const range = (e: Extract<PriceEstimate, { status: 'estimate' }>) =>
  e.low_cents === e.high_cents ? money(e.low_cents) : `${money(e.low_cents)} to ${money(e.high_cents)}`;

export function PriceCard({ input, onUse }: { input: PriceInput | null; onUse: (cents: number) => void }) {
  const theme = useTheme();
  const { status, estimate } = usePriceEstimate(input);
  if (status === 'idle') return <T v="small" tone="muted">Add a title, category and condition to see a suggested price.</T>;
  if (status === 'failed') return <T v="small" tone="muted">Price suggestions aren’t available right now. You can set your own price.</T>;
  if (!estimate) return <T v="small" tone="muted">Working out a price…</T>;
  if (!hasRange(estimate) || !input) return <T v="small" tone="muted">Not enough similar items to suggest a price. You can set your own.</T>;
  const what = `${estimate.brand_known && input.brand ? `${input.brand} ` : ''}${label(input.category).toLowerCase()}`;
  return (
    <View style={[styles.card, { backgroundColor: theme.surface, opacity: status === 'loading' ? 0.5 : 1 }]}>
      <T v="small" style={styles.bold}>Suggested listing price</T>
      <T v="title" accessibilityLiveRegion="polite">{money(estimate.middle_cents)}</T>
      <T>Similar items are usually listed for {range(estimate)}.</T>
      {estimate.reasons.map((r) => <T key={r}>{r}</T>)}
      {input.brand && !estimate.brand_known ? <T>We don’t have enough {input.brand} items to compare, so this is less certain.</T> : null}
      <T v="small" tone="muted">Based on {estimate.similar_count.toLocaleString('en-US')} past US listings ({what}) from 2023. It’s a guide, not a promise of what it will sell for.</T>
      <Button title={`Use ${money(estimate.middle_cents)}`} kind="secondary" onPress={() => onUse(estimate.middle_cents)} disabled={status === 'loading'} style={{ backgroundColor: theme.bg }} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: RADIUS, padding: 16, gap: 8 },
  bold: { fontWeight: '600' },
});
