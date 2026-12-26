import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Alert } from 'react-native';

import { track } from '@/lib/analytics';
import { saveSearch } from '@/lib/api';
import { errorText } from '@/lib/format';
import type { Filters } from '@/lib/types';
import { Button, T } from './ui';

export const canSave = (f: Filters | null): f is Filters => !!f && !!(f.query?.trim() || f.category || f.max_price_cents || f.size || f.brand);

/** Turns the current search into an alert. Nothing is saved without a tap. */
export function SaveSearch({ filters, from }: { filters: Filters; from: 'search' | 'assistant' }) {
  const key = JSON.stringify(filters);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (saved === key) return <T v="small" tone="muted" accessibilityLiveRegion="polite">Saved. We’ll alert you when a new item matches.</T>;
  async function save() {
    setBusy(true);
    try {
      await saveSearch(filters);
      track('search_saved', { from });
      void Haptics.selectionAsync();
      setSaved(key);
    } catch (e) { Alert.alert('Search not saved', errorText(e)); }
    setBusy(false);
  }
  return <Button kind="secondary" title="Alert me about new matches" onPress={save} busy={busy} />;
}
