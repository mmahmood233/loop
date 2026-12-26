export const CATEGORIES = ['t-shirt', 'top', 'shirt', 'sweater', 'hoodie', 'jacket', 'coat', 'dress', 'skirt', 'trousers', 'jeans', 'shorts', 'activewear', 'sneakers', 'other'] as const;
export const CONDITIONS = ['new', 'like_new', 'good', 'fair', 'poor'] as const;
export type Category = (typeof CATEGORIES)[number];
export type Condition = (typeof CONDITIONS)[number];
export type ListingStatus = 'draft' | 'checking' | 'held' | 'active' | 'reserved' | 'sold';

export type Listing = {
  id: string;
  seller_id: string;
  title: string;
  description: string;
  category: Category;
  brand: string | null;
  size: string | null;
  colour: string | null;
  condition: Condition;
  price_cents: number;
  status: ListingStatus;
  is_demo: boolean;
  photos: { path: string; position: number }[];
  seller: { id: string; display_name: string; avatar_path: string | null } | null;
};

export type Filters = { query?: string | null; category?: Category | null; max_price_cents?: number | null; size?: string | null; brand?: string | null };

export type SavedSearch = Filters & { id: string };
export type Alert = {
  id: string;
  kind: 'search_match' | 'price_tip' | 'photo_tip' | 'listing_held' | 'listing_approved' | 'listing_rejected';
  item_count: number;
  read_at: string | null;
  created_at: string;
  listing: Listing | null;
  search: SavedSearch | null;
};
export type SafetyCheck = { result: 'allow' | 'warn' | 'hold'; reasons: string[]; checked_by: 'rules' | 'ai' | 'person' };
export type PhotoTip = { id: string; reasons: ('dark' | 'blurry' | 'few_photos')[] };
export type Taste = { categories: Category[]; sizes: string[]; brands: string[] };
export type Review = { listing: Listing; held: boolean; reasons: string[]; reports: number };
export type PriceTip = { id: string; suggested_cents: number; usual_cents: number | null };

export type Conversation = {
  id: string;
  buyer_id: string;
  seller_id: string;
  last_message: string | null;
  last_message_at: string;
  buyer_read_at: string;
  seller_read_at: string;
  buyer: { display_name: string } | null;
  seller: { display_name: string } | null;
  listing: Listing | null;
};

export type Message = { id: string; conversation_id: string; sender_id: string; body: string; offer_id: string | null; created_at: string };
export type Offer = { id: string; amount_cents: number; status: 'pending' | 'accepted' | 'declined' | 'withdrawn' };

export type PriceInput = { title: string; category: Category; brand: string | null; size: string | null; condition: Condition };
export type PriceEstimate =
  | { status: 'estimate'; low_cents: number; middle_cents: number; high_cents: number; similar_count: number; brand_known: boolean; reasons: string[] }
  | { status: 'not_enough_data'; low_cents: null; middle_cents: null; high_cents: null; similar_count: number; brand_known: boolean; reasons: string[] };

export type ListingDraft = {
  title: string;
  category: Category;
  brand: string | null;
  size: string | null;
  colour: string;
  condition: Condition;
  flaws: string[];
  description: string;
  confidence: Record<'category' | 'brand' | 'size' | 'colour' | 'condition', number>;
};
