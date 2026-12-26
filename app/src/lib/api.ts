import { randomUUID } from 'expo-crypto';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { supabase } from './supabase';
import type { Alert, Category, Condition, Conversation, Filters, Listing, ListingStatus, Message, Offer, PriceTip, SafetyCheck, SavedSearch } from './types';

const LISTING = 'id,seller_id,title,description,category,brand,size,colour,condition,price_cents,status,is_demo,photos:listing_photos(path,position),seller:profiles!seller_id(id,display_name)';
export const PAGE = 20;

type Result<T> = { data: T | null; error: { message: string } | null };
function unwrap<T>({ data, error }: Result<T>): T {
  if (error) throw error;
  return data as T;
}
const sorted = (l: Listing): Listing => ({ ...l, photos: [...l.photos].sort((a, b) => a.position - b.position) });
const listings = (rows: unknown) => (rows as Listing[]).map(sorted);

export const photoUrl = (path: string) => supabase.storage.from('listing-photos').getPublicUrl(path).data.publicUrl;

export async function searchListings(filters: Filters = {}, page = 0) {
  let q = supabase.from('listings').select(LISTING).eq('status', 'active');
  if (filters.query?.trim()) q = q.textSearch('search', filters.query.trim(), { type: 'websearch', config: 'english' });
  if (filters.category) q = q.eq('category', filters.category);
  if (filters.max_price_cents) q = q.lte('price_cents', filters.max_price_cents);
  if (filters.size) q = q.ilike('size', filters.size.replace(/[%_\\]/g, '\\$&'));
  if (filters.brand) q = q.ilike('brand', filters.brand.replace(/[%_\\]/g, '\\$&'));
  return listings(unwrap(await q.order('published_at', { ascending: false }).order('id').range(page * PAGE, page * PAGE + PAGE - 1)));
}

/** Items in the order of `ids`. Any that are gone or hidden are left out. */
export async function listingsByIds(ids: string[]) {
  if (!ids.length) return [];
  const found = new Map(listings(unwrap(await supabase.from('listings').select(LISTING).in('id', ids).eq('status', 'active'))).map((l) => [l.id, l]));
  return ids.flatMap((id) => found.get(id) ?? []);
}

export const similarListings = async (id: string) =>
  listingsByIds((unwrap(await supabase.rpc('similar_listings', { p_listing: id, p_count: 10 })) as { id: string }[]).map((r) => r.id));

export async function recordView(id: string) {
  unwrap(await supabase.rpc('record_view', { p_listing: id }));
}

/** Forgets what the person looked at. Saved items still shape their feed. */
export async function clearViews() {
  unwrap(await supabase.rpc('clear_views'));
}

export async function getListing(id: string) {
  const row = unwrap(await supabase.from('listings').select(LISTING).eq('id', id).maybeSingle());
  return row ? sorted(row as unknown as Listing) : null;
}

export const myListings = async (userId: string) =>
  listings(unwrap(await supabase.from('listings').select(LISTING).eq('seller_id', userId).order('created_at', { ascending: false })));

export async function favouriteListings() {
  const rows = unwrap(await supabase.from('favourites').select(`listing:listings(${LISTING})`).order('created_at', { ascending: false }));
  return listings((rows as unknown as { listing: Listing | null }[]).flatMap((r) => (r.listing ? [r.listing] : [])));
}

export const isFavourite = async (listingId: string) =>
  unwrap(await supabase.from('favourites').select('listing_id').eq('listing_id', listingId)).length > 0;

export async function setFavourite(listingId: string, on: boolean) {
  const { error } = on
    ? await supabase.from('favourites').insert({ listing_id: listingId })
    : await supabase.from('favourites').delete().eq('listing_id', listingId);
  if (error && error.code !== '23505') throw error;
}

/** Shrinks a photo and re-encodes it, which also removes its location data. */
export async function preparePhoto(uri: string, width: number, height: number) {
  const context = ImageManipulator.manipulate(uri);
  if (Math.max(width, height) > 1600) context.resize(width >= height ? { width: 1600 } : { height: 1600 });
  const image = await context.renderAsync();
  return (await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 })).uri;
}

export type NewListing = { title: string; description: string; category: Category; brand: string | null; size: string | null; colour: string | null; condition: Condition; price_cents: number };

export async function publishListing(userId: string, input: NewListing, photos: string[]) {
  const id = randomUUID();
  const paths: string[] = [];
  unwrap(await supabase.from('listings').insert({ id, ...input }));
  try {
    for (const [position, uri] of photos.entries()) {
      const path = `${userId}/${id}/${randomUUID()}.jpg`;
      unwrap(await supabase.storage.from('listing-photos').upload(path, await new File(uri).arrayBuffer(), { contentType: 'image/jpeg' }));
      paths.push(path);
      unwrap(await supabase.from('listing_photos').insert({ listing_id: id, path, position }));
    }
    await setListingStatus(id, 'active');
    return id;
  } catch (error) {
    // Leave nothing half-published. The form still holds everything for a retry.
    if (paths.length) await supabase.storage.from('listing-photos').remove(paths);
    await supabase.from('listings').delete().eq('id', id);
    throw error;
  }
}

export async function setListingStatus(id: string, status: ListingStatus) {
  unwrap(await supabase.rpc('set_listing_status', { p_listing: id, p_status: status }));
}

export async function deleteListing(listing: Listing) {
  const rows = unwrap(await supabase.from('listings').delete().eq('id', listing.id).select('id'));
  if (rows.length && listing.photos.length) await supabase.storage.from('listing-photos').remove(listing.photos.map((p) => p.path));
}

export const listingCheck = async (id: string) =>
  unwrap(await supabase.from('safety_checks').select('result,reasons').eq('listing_id', id).maybeSingle()) as SafetyCheck | null;

export const openTip = async (listingId: string) =>
  unwrap(await supabase.from('price_tips').select('id,suggested_cents,usual_cents').eq('listing_id', listingId).eq('status', 'open').maybeSingle()) as PriceTip | null;

export async function answerTip(id: string, use: boolean) {
  unwrap(await supabase.rpc('answer_price_tip', { p_tip: id, p_use: use }));
}

const SEARCH = 'id,query,category,max_price_cents,size,brand';
export const savedSearches = async () =>
  unwrap(await supabase.from('saved_searches').select(SEARCH).order('created_at', { ascending: false })) as SavedSearch[];

export async function saveSearch(f: Filters) {
  const row = { query: f.query?.trim() || null, category: f.category ?? null, max_price_cents: f.max_price_cents ?? null, size: f.size?.trim() || null, brand: f.brand?.trim() || null };
  const { error } = await supabase.from('saved_searches').insert(row);
  // Saving the same search again is fine. A policy error here means the limit of 20 is reached.
  if (error?.code === '42501') throw { message: 'too_many_searches' };
  if (error && error.code !== '23505') throw error;
}

export async function removeSearch(id: string) {
  unwrap(await supabase.from('saved_searches').delete().eq('id', id));
}

export async function getAlerts() {
  const rows = unwrap(await supabase.from('notifications').select(`id,kind,item_count,read_at,created_at,listing:listings(${LISTING}),search:saved_searches(${SEARCH})`).order('created_at', { ascending: false }).limit(50)) as unknown as Alert[];
  return rows.map((a) => ({ ...a, listing: a.listing && sorted(a.listing) }));
}

export async function unreadAlerts() {
  const { count, error } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null);
  if (error) throw error;
  return count ?? 0;
}

export async function markAlertsRead() {
  unwrap(await supabase.rpc('mark_alerts_read'));
}

/** Messages from the other person that look unsafe. */
export async function messageWarnings(ids: string[]) {
  if (!ids.length) return new Set<string>();
  const rows = unwrap(await supabase.from('safety_checks').select('message_id').eq('result', 'warn').in('message_id', ids)) as { message_id: string }[];
  return new Set(rows.map((r) => r.message_id));
}

const CONVERSATION = `id,buyer_id,seller_id,last_message,last_message_at,buyer_read_at,seller_read_at,buyer:profiles!buyer_id(display_name),seller:profiles!seller_id(display_name),listing:listings(${LISTING})`;

export const getConversations = async () =>
  unwrap(await supabase.from('conversations').select(CONVERSATION).not('last_message', 'is', null).order('last_message_at', { ascending: false })) as unknown as Conversation[];

export const getConversation = async (id: string) =>
  unwrap(await supabase.from('conversations').select(CONVERSATION).eq('id', id).maybeSingle()) as unknown as Conversation | null;

export const isUnread = (c: Conversation, userId: string) =>
  new Date(c.last_message_at) > new Date(c.buyer_id === userId ? c.buyer_read_at : c.seller_read_at);

export const startConversation = async (listingId: string) =>
  unwrap(await supabase.rpc('start_conversation', { p_listing: listingId })) as string;

/** Newest first, matching the inverted chat list. */
export const getMessages = async (id: string) =>
  unwrap(await supabase.from('messages').select('*').eq('conversation_id', id).order('created_at', { ascending: false }).limit(200)) as Message[];

export const getOffers = async (id: string) =>
  unwrap(await supabase.from('offers').select('id,amount_cents,status').eq('conversation_id', id)) as Offer[];

export async function sendMessage(conversationId: string, body: string) {
  unwrap(await supabase.from('messages').insert({ conversation_id: conversationId, body: body.trim() }));
}
export async function makeOffer(conversationId: string, cents: number) {
  unwrap(await supabase.rpc('make_offer', { p_conversation: conversationId, p_amount_cents: cents }));
}
export async function respondToOffer(offerId: string, accept: boolean) {
  unwrap(await supabase.rpc('respond_to_offer', { p_offer: offerId, p_accept: accept }));
}
export async function markRead(conversationId: string) {
  unwrap(await supabase.rpc('mark_read', { p_conversation: conversationId }));
}

export async function report(target: { listing_id?: string; reported_user_id?: string }, reason: string) {
  unwrap(await supabase.from('reports').insert({ ...target, reason }));
}
export async function blockUser(userId: string) {
  const { error } = await supabase.from('blocks').insert({ blocked_id: userId });
  if (error && error.code !== '23505') throw error;
}

export const getProfile = async (id: string) =>
  unwrap(await supabase.from('profiles').select('display_name').eq('id', id).single()) as { display_name: string };

export async function deleteAccount(userId: string) {
  const paths = (await myListings(userId)).flatMap((l) => l.photos.map((p) => p.path));
  if (paths.length) unwrap(await supabase.storage.from('listing-photos').remove(paths));
  unwrap(await supabase.rpc('delete_account'));
  await supabase.auth.signOut({ scope: 'local' });
}
