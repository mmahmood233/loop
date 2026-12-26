-- Stage 1: marketplace. Anything that changes shared state (offers, reservations,
-- conversations) goes through a function, so clients can't skip the rules.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create type public.listing_category as enum ('t-shirt','top','shirt','sweater','hoodie','jacket','coat','dress','skirt','trousers','jeans','shorts','activewear','sneakers','other');
create type public.listing_condition as enum ('new','like_new','good','fair','poor');
create type public.listing_status as enum ('draft','active','reserved','sold');
create type public.offer_status as enum ('pending','accepted','declined','withdrawn');

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
  avatar_path text,
  created_at timestamptz not null default now()
);

create table public.preferences (
  user_id uuid primary key default auth.uid() references public.profiles on delete cascade,
  sizes text[] not null default '{}' check (cardinality(sizes) <= 20),
  brands text[] not null default '{}' check (cardinality(brands) <= 50),
  updated_at timestamptz not null default now()
);

create table public.listings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null default auth.uid() references public.profiles on delete cascade,
  title text not null check (char_length(btrim(title)) between 3 and 80),
  description text not null default '' check (char_length(description) <= 1000),
  category public.listing_category not null,
  brand text check (char_length(brand) <= 60),
  size text check (char_length(size) <= 20),
  colour text check (char_length(colour) <= 30),
  condition public.listing_condition not null,
  price_cents integer not null check (price_cents between 100 and 1000000),
  status public.listing_status not null default 'draft',
  is_demo boolean not null default false,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  search tsvector generated always as (
    to_tsvector('english'::regconfig, title || ' ' || coalesce(brand,'') || ' ' || coalesce(colour,'') || ' ' || description)
  ) stored
);
create index listings_feed on public.listings (published_at desc, id) where status = 'active';
create index listings_seller on public.listings (seller_id, created_at desc);
create index listings_search on public.listings using gin (search);

create table public.listing_photos (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings on delete cascade,
  path text not null unique,
  position smallint not null check (position between 0 and 3),
  unique (listing_id, position)
);

create table public.favourites (
  user_id uuid not null default auth.uid() references public.profiles on delete cascade,
  listing_id uuid not null references public.listings on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, listing_id)
);
create index favourites_listing on public.favourites (listing_id);

create table public.blocks (
  blocker_id uuid not null default auth.uid() references public.profiles on delete cascade,
  blocked_id uuid not null references public.profiles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index blocks_blocked on public.blocks (blocked_id);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null default auth.uid() references public.profiles on delete cascade,
  listing_id uuid references public.listings on delete set null,
  reported_user_id uuid references public.profiles on delete set null,
  reason text not null check (reason in ('scam','counterfeit','prohibited','offensive','other')),
  details text check (char_length(details) <= 500),
  created_at timestamptz not null default now()
);
create index reports_reporter on public.reports (reporter_id);
create index reports_listing on public.reports (listing_id);
create index reports_user on public.reports (reported_user_id);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings on delete cascade,
  buyer_id uuid not null references public.profiles on delete cascade,
  seller_id uuid not null references public.profiles on delete cascade,
  last_message text,
  last_message_at timestamptz not null default now(),
  buyer_read_at timestamptz not null default now(),
  seller_read_at timestamptz not null default now(),
  unique (listing_id, buyer_id),
  check (buyer_id <> seller_id)
);
create index conversations_buyer on public.conversations (buyer_id, last_message_at desc);
create index conversations_seller on public.conversations (seller_id, last_message_at desc);

create table public.offers (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations on delete cascade,
  amount_cents integer not null check (amount_cents between 100 and 1000000),
  status public.offer_status not null default 'pending',
  created_at timestamptz not null default now()
);
create unique index offers_one_pending on public.offers (conversation_id) where status = 'pending';
create index offers_conversation on public.offers (conversation_id, created_at);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations on delete cascade,
  sender_id uuid not null default auth.uid() references public.profiles on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  offer_id uuid references public.offers on delete cascade,
  created_at timestamptz not null default now()
);
create index messages_conversation on public.messages (conversation_id, created_at);
create index messages_sender on public.messages (sender_id);
create index messages_offer on public.messages (offer_id);

-- Helpers -------------------------------------------------------------------

create function private.is_blocked(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.blocks
    where (blocker_id = (select auth.uid()) and blocked_id = other)
       or (blocker_id = other and blocked_id = (select auth.uid())));
$$;

create function private.in_conversation(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.conversations
    where id = cid and (select auth.uid()) in (buyer_id, seller_id));
$$;

create function private.can_message(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.conversations c
    where c.id = cid and (select auth.uid()) in (c.buyer_id, c.seller_id)
      and not private.is_blocked(case when c.buyer_id = (select auth.uid()) then c.seller_id else c.buyer_id end));
$$;

create function private.on_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name) values (new.id,
    coalesce(nullif(left(btrim(new.raw_user_meta_data ->> 'display_name'), 40), ''), 'New member'));
  insert into public.preferences (user_id) values (new.id);
  return new;
end $$;
create trigger on_signup after insert on auth.users for each row execute function private.on_signup();

create function private.on_message() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.conversations set
    last_message = left(new.body, 120), last_message_at = new.created_at,
    buyer_read_at  = case when buyer_id  = new.sender_id then new.created_at else buyer_read_at end,
    seller_read_at = case when seller_id = new.sender_id then new.created_at else seller_read_at end
  where id = new.conversation_id;
  return new;
end $$;
create trigger on_message after insert on public.messages for each row execute function private.on_message();

-- Actions -------------------------------------------------------------------

create function public.set_listing_status(p_listing uuid, p_status public.listing_status) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.listings;
begin
  select * into l from public.listings where id = p_listing and seller_id = (select auth.uid()) for update;
  if not found then raise exception 'listing_not_found'; end if;
  if p_status = 'reserved' then raise exception 'reserve_by_accepting_offer'; end if;
  if l.status = 'sold' and p_status <> 'sold' then raise exception 'listing_already_sold'; end if;
  if p_status = 'active' and not exists (select 1 from public.listing_photos where listing_id = p_listing) then
    raise exception 'photo_required';
  end if;
  update public.listings set status = p_status,
    published_at = case when p_status = 'active' then coalesce(published_at, now()) else published_at end
  where id = p_listing;
  -- Relisting cancels the deal that reserved it.
  if l.status = 'reserved' and p_status in ('active','draft') then
    update public.offers o set status = 'declined' from public.conversations c
    where o.conversation_id = c.id and c.listing_id = p_listing and o.status = 'accepted';
  end if;
  if p_status = 'sold' then
    update public.offers o set status = 'declined' from public.conversations c
    where o.conversation_id = c.id and c.listing_id = p_listing and o.status = 'pending';
  end if;
end $$;

create function public.start_conversation(p_listing uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare l public.listings; me uuid := (select auth.uid()); cid uuid;
begin
  select id into cid from public.conversations where listing_id = p_listing and buyer_id = me;
  if found then return cid; end if;
  select * into l from public.listings where id = p_listing and status = 'active';
  if me is null or not found then raise exception 'listing_unavailable'; end if;
  if l.seller_id = me then raise exception 'own_listing'; end if;
  if private.is_blocked(l.seller_id) then raise exception 'listing_unavailable'; end if;
  insert into public.conversations (listing_id, buyer_id, seller_id) values (l.id, me, l.seller_id)
  on conflict (listing_id, buyer_id) do update set listing_id = excluded.listing_id returning id into cid;
  return cid;
end $$;

create function public.make_offer(p_conversation uuid, p_amount_cents integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c public.conversations; l public.listings; me uuid := (select auth.uid()); oid uuid;
begin
  select * into c from public.conversations where id = p_conversation and buyer_id = me;
  if not found then raise exception 'conversation_not_found'; end if;
  if private.is_blocked(c.seller_id) then raise exception 'blocked'; end if;
  select * into l from public.listings where id = c.listing_id for update;
  if l.status <> 'active' then raise exception 'listing_unavailable'; end if;
  if p_amount_cents is null or p_amount_cents < 100 or p_amount_cents > l.price_cents then raise exception 'invalid_amount'; end if;
  update public.offers set status = 'withdrawn' where conversation_id = c.id and status = 'pending';
  insert into public.offers (conversation_id, amount_cents) values (c.id, p_amount_cents) returning id into oid;
  insert into public.messages (conversation_id, sender_id, body, offer_id)
  values (c.id, me, 'Offered $' || to_char(p_amount_cents / 100.0, 'FM999990.00'), oid);
  return oid;
end $$;

create function public.respond_to_offer(p_offer uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.offers; c public.conversations; l public.listings; me uuid := (select auth.uid());
begin
  select cv.* into c from public.conversations cv join public.offers f on f.conversation_id = cv.id
  where f.id = p_offer and cv.seller_id = me;
  if not found or p_accept is null then raise exception 'offer_not_found'; end if;
  if private.is_blocked(c.buyer_id) then raise exception 'blocked'; end if;
  -- Always lock the listing first, so two offers can't both be accepted.
  select * into l from public.listings where id = c.listing_id for update;
  select * into o from public.offers where id = p_offer for update;
  if o.status <> 'pending' then raise exception 'offer_closed'; end if;
  if p_accept then
    if l.status <> 'active' then raise exception 'listing_unavailable'; end if;
    update public.offers set status = 'accepted' where id = o.id;
    update public.offers f set status = 'declined' from public.conversations cv
    where f.conversation_id = cv.id and cv.listing_id = l.id and f.status = 'pending';
    update public.listings set status = 'reserved' where id = l.id;
  else
    update public.offers set status = 'declined' where id = o.id;
  end if;
  insert into public.messages (conversation_id, sender_id, body, offer_id)
  values (c.id, me, case when p_accept then 'Offer accepted' else 'Offer declined' end, o.id);
end $$;

create function public.mark_read(p_conversation uuid) returns void
language sql security definer set search_path = '' as $$
  update public.conversations set
    buyer_read_at  = case when buyer_id  = (select auth.uid()) then now() else buyer_read_at end,
    seller_read_at = case when seller_id = (select auth.uid()) then now() else seller_read_at end
  where id = p_conversation and (select auth.uid()) in (buyer_id, seller_id);
$$;

create function public.delete_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_signed_in'; end if;
  delete from auth.users where id = (select auth.uid());
end $$;

-- Permissions ---------------------------------------------------------------

revoke all on all tables in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon;
revoke execute on all functions in schema private from public;
grant execute on function private.is_blocked(uuid), private.in_conversation(uuid), private.can_message(uuid) to authenticated;
grant execute on function public.set_listing_status(uuid, public.listing_status), public.start_conversation(uuid),
  public.make_offer(uuid, integer), public.respond_to_offer(uuid, boolean), public.mark_read(uuid), public.delete_account() to authenticated;

grant select on public.profiles, public.preferences, public.listings, public.listing_photos, public.favourites,
  public.blocks, public.conversations, public.offers, public.messages to authenticated;
grant update (display_name, avatar_path) on public.profiles to authenticated;
grant update (sizes, brands, updated_at) on public.preferences to authenticated;
grant insert (id, title, description, category, brand, size, colour, condition, price_cents),
  update (title, description, category, brand, size, colour, condition, price_cents), delete on public.listings to authenticated;
grant insert, delete on public.listing_photos to authenticated;
grant insert (listing_id), delete on public.favourites to authenticated;
grant insert (blocked_id), delete on public.blocks to authenticated;
grant insert (listing_id, reported_user_id, reason, details) on public.reports to authenticated;
grant insert (conversation_id, body) on public.messages to authenticated;
grant all on all tables in schema public to service_role;

alter table public.profiles enable row level security;
alter table public.preferences enable row level security;
alter table public.listings enable row level security;
alter table public.listing_photos enable row level security;
alter table public.favourites enable row level security;
alter table public.blocks enable row level security;
alter table public.reports enable row level security;
alter table public.conversations enable row level security;
alter table public.offers enable row level security;
alter table public.messages enable row level security;

create policy "read profiles" on public.profiles for select to authenticated using (true);
create policy "edit own profile" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "read own preferences" on public.preferences for select to authenticated using (user_id = (select auth.uid()));
create policy "edit own preferences" on public.preferences for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "read listings" on public.listings for select to authenticated
  using (seller_id = (select auth.uid()) or (status <> 'draft' and not private.is_blocked(seller_id)));
create policy "add own listing" on public.listings for insert to authenticated with check (seller_id = (select auth.uid()));
create policy "edit own open listing" on public.listings for update to authenticated
  using (seller_id = (select auth.uid()) and status in ('draft','active')) with check (seller_id = (select auth.uid()));
create policy "delete own open listing" on public.listings for delete to authenticated
  using (seller_id = (select auth.uid()) and status in ('draft','active'));

create policy "read visible photos" on public.listing_photos for select to authenticated
  using (exists (select 1 from public.listings l where l.id = listing_id));
create policy "add own photos" on public.listing_photos for insert to authenticated
  with check (path like (select auth.uid())::text || '/%'
    and exists (select 1 from public.listings l where l.id = listing_id and l.seller_id = (select auth.uid()) and l.status = 'draft'));
create policy "delete own draft photos" on public.listing_photos for delete to authenticated
  using (exists (select 1 from public.listings l where l.id = listing_id and l.seller_id = (select auth.uid()) and l.status = 'draft'));

create policy "read own favourites" on public.favourites for select to authenticated using (user_id = (select auth.uid()));
create policy "add favourite" on public.favourites for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (select 1 from public.listings l where l.id = listing_id));
create policy "remove favourite" on public.favourites for delete to authenticated using (user_id = (select auth.uid()));

create policy "read own blocks" on public.blocks for select to authenticated using (blocker_id = (select auth.uid()));
create policy "add block" on public.blocks for insert to authenticated with check (blocker_id = (select auth.uid()));
create policy "remove block" on public.blocks for delete to authenticated using (blocker_id = (select auth.uid()));
create policy "send report" on public.reports for insert to authenticated with check (reporter_id = (select auth.uid()));

create policy "read own conversations" on public.conversations for select to authenticated using ((select auth.uid()) in (buyer_id, seller_id));
create policy "read own offers" on public.offers for select to authenticated using (private.in_conversation(conversation_id));
create policy "read own messages" on public.messages for select to authenticated using (private.in_conversation(conversation_id));
create policy "send message" on public.messages for insert to authenticated
  with check (sender_id = (select auth.uid()) and private.can_message(conversation_id));

alter publication supabase_realtime add table public.messages;

-- Photos --------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('listing-photos', 'listing-photos', true, 8388608, array['image/jpeg','image/png','image/webp']);
create policy "upload own photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'listing-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "list own photos" on storage.objects for select to authenticated
  using (bucket_id = 'listing-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "delete own photos" on storage.objects for delete to authenticated
  using (bucket_id = 'listing-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
