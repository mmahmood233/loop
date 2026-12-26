import type { Filters, ListingStatus, SafetyCheck } from './types';

export const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

/** Turns "12", "12.5" or "$12,50" into cents. Returns null for anything else. */
export function parseMoney(text: string): number | null {
  const clean = text.trim().replace(/^\$/, '').replace(',', '.');
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

export const label = (value: string) => {
  const text = value.replace('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const STATUS: Partial<Record<ListingStatus, string>> = { checking: 'Being checked', held: 'On hold' };
/** `checkedBy` says who held the item. Without it, "On hold" is true both while we review it and after a no. */
export const statusLabel = (status: ListingStatus, checkedBy?: SafetyCheck['checked_by']) =>
  status === 'held' && checkedBy ? (checkedBy === 'person' ? 'Not approved' : 'Under review') : STATUS[status] ?? label(status);

/** A saved search in words, such as "Nike sneakers, size 9, under $80". */
export function describeSearch(s: Filters) {
  const what = [s.brand, s.query, s.category].filter(Boolean).join(' ');
  const parts = [what, s.size && `size ${s.size}`, s.max_price_cents && `under ${money(s.max_price_cents)}`].filter(Boolean).join(', ');
  return parts.charAt(0).toUpperCase() + parts.slice(1);
}

const REASONS: Record<string, string> = {
  copied_photo: 'a photo is already used in someone else’s listing',
  replica: 'it may be a replica',
  banned_item: 'it may be something Loop doesn’t allow',
  off_app_payment: 'it asks buyers to pay outside the app',
  off_app_contact: 'it shares contact details',
  scam_pattern: 'it looks like a known scam',
  reported: 'other members reported it',
};
const REVIEW: Record<string, string> = {
  copied_photo: 'Same photo as another seller', replica: 'Possible replica', banned_item: 'Possibly not allowed', off_app_payment: 'Asks for payment outside Loop',
  off_app_contact: 'Shares contact details', scam_pattern: 'Looks like a known scam', price_too_low: 'Very low price', reported: 'Reported before',
  reported_scam: 'Reported as a scam', reported_counterfeit: 'Reported as fake', reported_prohibited: 'Reported as fake or prohibited', reported_offensive: 'Reported as offensive', reported_other: 'Reported',
};
export const reviewReason = (reason: string) => REVIEW[reason] ?? label(reason);
const PHOTO_TIPS: Record<string, string> = {
  dark: 'Your first photo is dark. Try daylight, near a window.',
  blurry: 'Your first photo looks blurry. Hold the phone still and tap the item to focus.',
  few_photos: 'Buyers like to see more than one photo. Add the back, the label or any marks.',
};
export const photoTip = (reason: string) => PHOTO_TIPS[reason] ?? '';
export const holdReason = (reasons: string[]) => reasons.map((r) => REASONS[r]).filter(Boolean).join(', and ') || 'something needs a closer look';

const MESSAGES: Record<string, string> = {
  photo_required: 'Add at least one photo first.',
  listing_unavailable: 'This item is no longer available.',
  listing_already_sold: 'This item is already sold.',
  own_listing: 'This is your own item.',
  invalid_amount: 'Offer between $1 and the asking price.',
  offer_closed: 'This offer is already closed.',
  listing_being_checked: 'This item is still being checked.',
  too_many_photos: 'An item can have up to four photos.',
  tip_closed: 'This price tip is no longer available.',
  too_many_searches: 'You can save up to 20 searches. Remove one first.',
  blocked: 'You can’t contact this person.',
  'Invalid login credentials': 'Wrong email or password.',
  'User already registered': 'That email already has an account. Sign in instead.',
};

export function errorText(error: unknown): string {
  const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : '';
  if (MESSAGES[message]) return MESSAGES[message];
  if (/network|fetch|connect/i.test(message)) return 'No connection. Check your internet and try again.';
  if (error instanceof UserError) return message;
  return 'Something went wrong. Please try again.';
}

/** An error whose message is already written for the user. */
export class UserError extends Error {}
