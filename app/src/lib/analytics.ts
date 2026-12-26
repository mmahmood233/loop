import type { Analytics } from '@react-native-firebase/analytics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { useSyncExternalStore } from 'react';

import type { Category, Condition } from './types';

/**
 * Every event the app can send. Keep it to counts and fixed categories:
 * no names, emails, IDs, messages, search text, titles or prices.
 */
type Events = {
  sign_up: { method: 'email' };
  login: { method: 'email' };
  ai_draft_used: { photo_count: number; category: Category };
  listing_published: { category: Category; condition: Condition; used_ai: boolean };
  item_saved: { category: Category };
  item_sold: { category: Category };
  offer_made: Record<string, never>;
  offer_answered: { accepted: boolean };
  search_saved: { from: 'search' | 'assistant' };
  price_tip_answered: { used: boolean };
  photo_tip_answered: { used: boolean };
  photo_search: { item_count: number };
  welcome_finished: { categories: number; sizes: number; brands: number };
  assistant_answered: { item_count: number };
};

type Consent = 'loading' | 'unset' | 'yes' | 'no';
const KEY = 'analytics-consent';
let consent: Consent = 'loading';
const listeners = new Set<() => void>();

type Firebase = typeof import('@react-native-firebase/analytics');
let native: { api: Firebase; analytics: Analytics } | null | undefined;

/** Firebase exists only in builds made with its config files, never in Expo Go. */
function firebase() {
  if (native !== undefined) return native;
  native = null;
  if (Constants.expoConfig?.extra?.firebase && Constants.executionEnvironment !== 'storeClient') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const api = require('@react-native-firebase/analytics') as Firebase;
      native = { api, analytics: api.getAnalytics() };
    } catch (error) {
      if (__DEV__) console.warn('Firebase Analytics is unavailable', error);
    }
  }
  return native;
}

function update(next: Consent) {
  consent = next;
  listeners.forEach((notify) => notify());
}

async function applyToFirebase(on: boolean) {
  try {
    const fb = firebase();
    if (fb) await fb.api.setAnalyticsCollectionEnabled(fb.analytics, on);
  } catch (error) {
    if (__DEV__) console.warn('Analytics setting failed', error);
  }
}

void (async () => {
  const saved = await AsyncStorage.getItem(KEY).catch(() => null);
  if (consent !== 'loading') return;
  await applyToFirebase(saved === 'yes');
  update(saved === 'yes' || saved === 'no' ? saved : 'unset');
})();

export async function setConsent(on: boolean) {
  update(on ? 'yes' : 'no');
  await AsyncStorage.setItem(KEY, on ? 'yes' : 'no').catch(() => undefined);
  await applyToFirebase(on);
}

export const useConsent = () =>
  useSyncExternalStore((notify) => { listeners.add(notify); return () => listeners.delete(notify); }, () => consent, () => consent);

function send(name: string, params: Record<string, string | number>) {
  if (consent !== 'yes') return;
  try {
    const fb = firebase();
    if (fb) fb.api.logEvent(fb.analytics, name as never, params as never);
    else if (__DEV__) console.log('[analytics]', name, JSON.stringify(params));
  } catch (error) {
    // Analytics must never break the app.
    if (__DEV__) console.warn('Analytics event failed', error);
  }
}

export function track<N extends keyof Events>(name: N, params: Events[N]) {
  send(name, Object.fromEntries(Object.entries(params).map(([k, v]) => [k, typeof v === 'boolean' ? Number(v) : v])) as Record<string, string | number>);
}

export const trackScreen = (screen: string) => send('screen_view', { screen_name: screen, screen_class: screen });
