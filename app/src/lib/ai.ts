import { File } from 'expo-file-system';

import { UserError } from './format';
import { supabase } from './supabase';
import type { Category, Filters, Listing, ListingDraft, PriceEstimate, PriceInput } from './types';

const URL_BASE = process.env.EXPO_PUBLIC_AI_URL;

const MESSAGES: Record<string, string> = {
  rate_limited: 'You’ve reached today’s AI limit. It resets tomorrow.',
  too_large: 'Those photos are too large.',
  invalid_input: 'The AI couldn’t use that. Try a clearer photo or message.',
  provider_timeout: 'The AI took too long. Please try again.',
};

async function call<T>(path: string, body: FormData | object): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const form = body instanceof FormData;
  let response: Response;
  try {
    response = await fetch(`${URL_BASE}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${data.session?.access_token}`, ...(form ? {} : { 'Content-Type': 'application/json' }) },
      body: form ? body : JSON.stringify(body),
    });
  } catch {
    throw new UserError('The AI helper is offline. You can carry on without it.');
  }
  const json = await response.json().catch(() => null);
  if (!response.ok || !json) throw new UserError(MESSAGES[json?.error?.code] ?? 'The AI helper isn’t available right now. You can carry on without it.');
  return json as T;
}

export function draftListing(photos: string[]) {
  const form = new FormData();
  for (const uri of photos) form.append('photos', new File(uri) as unknown as Blob, 'photo.jpg');
  return call<ListingDraft>('/v1/listing-draft', form);
}

/** Item ids for sale, closest look first. */
export function photoSearch(uri: string, category: Category | null) {
  const form = new FormData();
  form.append('photos', new File(uri) as unknown as Blob, 'photo.jpg');
  if (category) form.append('category', category);
  return call<{ ids: string[] }>('/v1/photo-search', form).then((r) => r.ids);
}

export const estimatePrice = (input: PriceInput) => call<PriceEstimate>('/v1/price-estimate', input);

/** Item ids for the personal feed, best first. Null when there is nothing to go on, or the service is slow or off. */
export async function personalFeed(): Promise<string[] | null> {
  try {
    const slow = new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000));
    const feed = await Promise.race([call<{ personal: boolean; ids: string[] }>('/v1/feed', {}), slow]);
    return feed?.personal && feed.ids.length ? feed.ids : null;
  } catch {
    return null;
  }
}

export type ChatTurn = { role: 'user' | 'assistant'; content: string };
type AssistantStep =
  | { action: 'search'; filters: Filters; message: null; item_ids: [] }
  | { action: 'answer'; filters: null; message: string; item_ids: string[] };

/** The AI picks the search, but the app runs it with the user's own permissions. */
export async function askAssistant(messages: ChatTurn[], search: (f: Filters) => Promise<Listing[]>) {
  const recent = messages.slice(-20).map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }));
  const first = await call<AssistantStep>('/v1/assistant/next', { messages: recent, items: null });
  if (first.action === 'answer') return { message: first.message, items: [] as Listing[], filters: null };
  const found = await search(first.filters);
  const items = found.map(({ id, title, price_cents, size, condition, description }) => ({ id, title, price_cents, size, condition, description }));
  const second = await call<AssistantStep>('/v1/assistant/next', { messages: recent, items });
  if (second.action !== 'answer') throw new UserError('The AI couldn’t answer that. Please try again.');
  return { message: second.message, items: found.filter((l) => second.item_ids.includes(l.id)), filters: first.filters };
}

export const suggestReplies = (input: { role: 'buyer' | 'seller'; item_title: string; price_cents: number; messages: { mine: boolean; content: string }[] }) =>
  call<{ suggestions: string[] }>('/v1/reply-suggestions', input).then((r) => r.suggestions);
