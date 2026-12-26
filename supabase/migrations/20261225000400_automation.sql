-- Stage 4: safety checks, saved-search alerts and price tips.
-- The server decides results; people can only read their own and answer them.

create extension if not exists pg_cron;

create table public.safety_checks (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid unique references public.listings on delete cascade,
  message_id uuid unique references public.messages on delete cascade,
  result text not null check (result in ('allow','warn','hold')),
  reasons text[] not null default '{}',
  checked_by text not null check (checked_by in ('rules','ai','person')),
  created_at timestamptz not null default now(),
  check (num_nonnulls(listing_id, message_id) = 1)
);

create table public.saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles on delete cascade,
  query text check (char_length(query) between 1 and 100),
  category public.listing_category,
  max_price_cents integer check (max_price_cents between 100 and 1000000),
  size text check (char_length(size) between 1 and 20),
  brand text check (char_length(brand) between 1 and 60),
  created_at timestamptz not null default now(),
  check (num_nonnulls(query, category, max_price_cents, size, brand) > 0)
);
create index saved_searches_user on public.saved_searches (user_id, created_at desc);
create unique index saved_searches_same on public.saved_searches (user_id, query, category, max_price_cents, size, brand) nulls not distinct;

-- Remembers what was already announced, so one item never triggers the same alert twice.
create table public.search_matches (
  search_id uuid not null references public.saved_searches on delete cascade,
  listing_id uuid not null references public.listings on delete cascade,
  created_at timestamptz not null default now(),
  primary key (search_id, listing_id)
);
create index search_matches_listing on public.search_matches (listing_id);

create table public.price_tips (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings on delete cascade,
  suggested_cents integer not null check (suggested_cents between 100 and 1000000),
  usual_cents integer check (usual_cents > 0),
  status text not null default 'open' check (status in ('open','used','dismissed')),
  created_at timestamptz not null default now()
);
create unique index price_tips_one_open on public.price_tips (listing_id) where status = 'open';
create index price_tips_listing on public.price_tips (listing_id, created_at desc);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  kind text not null check (kind in ('search_match','price_tip','listing_held')),
  listing_id uuid references public.listings on delete cascade,
  search_id uuid references public.saved_searches on delete cascade,
  item_count integer not null default 1,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_user on public.notifications (user_id, created_at desc);
create index notifications_listing on public.notifications (listing_id);
-- New matches add to the unread alert for that search instead of sending another one.
create unique index notifications_grouped on public.notifications (search_id) where read_at is null and search_id is not null;

-- Listings: publishing now goes through a check --------------------------------

create or replace function public.set_listing_status(p_listing uuid, p_status public.listing_status) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.listings;
begin
  select * into l from public.listings where id = p_listing and seller_id = (select auth.uid()) for update;
  if not found then raise exception 'listing_not_found'; end if;
  if p_status in ('checking','held') then raise exception 'not_allowed'; end if;
  if p_status = 'reserved' then raise exception 'reserve_by_accepting_offer'; end if;
  if l.status = 'sold' and p_status <> 'sold' then raise exception 'listing_already_sold'; end if;
  if l.status in ('checking','held') then raise exception 'listing_being_checked'; end if;
  if p_status = 'active' and not exists (select 1 from public.listing_photos where listing_id = p_listing) then
    raise exception 'photo_required';
  end if;
  -- A draft is checked first. The server makes it active.
  update public.listings set status = case when l.status = 'draft' and p_status = 'active' then 'checking' else p_status end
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

create function private.match_saved_searches(p_listing uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare matched uuid;
begin
  for matched in
    insert into public.search_matches (search_id, listing_id)
    select s.id, l.id from public.listings l join public.saved_searches s on s.user_id <> l.seller_id
    where l.id = p_listing and l.status = 'active'
      and (s.query is null or l.search @@ websearch_to_tsquery('english', s.query))
      and (s.category is null or s.category = l.category)
      and (s.max_price_cents is null or l.price_cents <= s.max_price_cents)
      and (s.size is null or lower(s.size) = lower(l.size))
      and (s.brand is null or lower(s.brand) = lower(l.brand))
      and not exists (select 1 from public.blocks b where (b.blocker_id, b.blocked_id) in ((s.user_id, l.seller_id), (l.seller_id, s.user_id)))
    on conflict do nothing returning search_id
  loop
    insert into public.notifications (user_id, kind, listing_id, search_id)
    select user_id, 'search_match', p_listing, id from public.saved_searches where id = matched
    on conflict (search_id) where read_at is null and search_id is not null
    do update set item_count = public.notifications.item_count + 1, listing_id = excluded.listing_id, created_at = now();
  end loop;
end $$;

-- Records a check and applies it. Used by the server after its rules (and AI, when needed) have run.
create function public.finish_listing_check(p_listing uuid, p_result text, p_reasons text[], p_checked_by text) returns text
language plpgsql security definer set search_path = '' as $$
declare l public.listings;
begin
  select * into l from public.listings where id = p_listing for update;
  if not found or l.status not in ('checking','held','active') then return null; end if;
  -- An approval by a person stands, unless a new reason to hold the listing turns up.
  if p_checked_by <> 'person' and exists (select 1 from public.safety_checks c
    where c.listing_id = p_listing and c.checked_by = 'person' and p_reasons <@ c.reasons) then
    if l.status = 'active' then perform private.match_saved_searches(p_listing); end if;
    return l.status;
  end if;
  -- Only a person can release a held item, so its reasons stay as they are.
  if l.status = 'held' and p_result <> 'hold' and p_checked_by <> 'person' then return 'held'; end if;
  insert into public.safety_checks (listing_id, result, reasons, checked_by) values (p_listing, p_result, p_reasons, p_checked_by)
  on conflict (listing_id) do update set result = excluded.result, reasons = excluded.reasons, checked_by = excluded.checked_by, created_at = now();
  if p_result = 'hold' then
    if l.status <> 'held' then
      update public.listings set status = 'held' where id = p_listing;
      insert into public.notifications (user_id, kind, listing_id) values (l.seller_id, 'listing_held', p_listing);
    end if;
    return 'held';
  end if;
  update public.listings set status = 'active', published_at = coalesce(published_at, now()) where id = p_listing and status <> 'active';
  perform private.match_saved_searches(p_listing);
  return 'active';
end $$;

-- For whoever runs the marketplace: select approve_listing('<id>');
create function public.approve_listing(p_listing uuid) returns text
language sql security definer set search_path = '' as $$
  select public.finish_listing_check(p_listing, 'allow', coalesce((select reasons from public.safety_checks where listing_id = p_listing), '{}'), 'person');
$$;

-- Messages: delivered at once, then checked --------------------------------------

create function private.queue_message_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.add_job('check_message', new.id);
  return new;
end $$;
create trigger queue_message_check after insert on public.messages for each row when (new.offer_id is null) execute function private.queue_message_check();

create function public.finish_message_check(p_message uuid, p_result text, p_reasons text[], p_checked_by text) returns void
language sql security definer set search_path = '' as $$
  insert into public.safety_checks (message_id, result, reasons, checked_by)
  select id, p_result, p_reasons, p_checked_by from public.messages where id = p_message
  on conflict (message_id) do update set result = excluded.result, reasons = excluded.reasons, checked_by = excluded.checked_by, created_at = now();
$$;

-- The person who sent a message isn't told it was flagged.
create function private.can_see_message_check(p_message uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.messages m where m.id = p_message and m.sender_id <> (select auth.uid()) and private.in_conversation(m.conversation_id));
$$;

-- Price tips -----------------------------------------------------------------------

create function private.queue_price_tips() returns void
language sql security definer set search_path = '' as $$
  select private.add_job('price_tip', l.id) from public.listings l
  where l.status = 'active' and l.published_at < now() - interval '14 days'
    and not exists (select 1 from public.price_tips t where t.listing_id = l.id and (t.status = 'open' or t.created_at > now() - interval '14 days'));
$$;
select cron.schedule('price-tips', '0 3 * * *', 'select private.queue_price_tips()');

create function public.save_price_tip(p_listing uuid, p_suggested_cents integer, p_usual_cents integer) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.listings;
begin
  select * into l from public.listings where id = p_listing and status = 'active' for update;
  if not found or p_suggested_cents >= l.price_cents then return; end if;
  insert into public.price_tips (listing_id, suggested_cents, usual_cents) values (p_listing, p_suggested_cents, p_usual_cents)
  on conflict (listing_id) where status = 'open' do nothing;
  if found then insert into public.notifications (user_id, kind, listing_id) values (l.seller_id, 'price_tip', p_listing); end if;
end $$;

create function public.answer_price_tip(p_tip uuid, p_use boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.price_tips; l public.listings;
begin
  select x.* into t from public.price_tips x join public.listings y on y.id = x.listing_id where x.id = p_tip and y.seller_id = (select auth.uid());
  if not found or p_use is null then raise exception 'tip_not_found'; end if;
  select * into l from public.listings where id = t.listing_id for update;
  select * into t from public.price_tips where id = p_tip for update;
  if t.status <> 'open' then raise exception 'tip_closed'; end if;
  if p_use then
    if l.status <> 'active' or t.suggested_cents >= l.price_cents then raise exception 'tip_closed'; end if;
    update public.listings set price_cents = t.suggested_cents where id = l.id;
  end if;
  update public.price_tips set status = case when p_use then 'used' else 'dismissed' end where id = t.id;
end $$;

create function public.mark_alerts_read() returns void
language sql security definer set search_path = '' as $$
  update public.notifications set read_at = now() where user_id = (select auth.uid()) and read_at is null;
$$;

create function private.can_save_search() returns boolean
language sql stable security definer set search_path = '' as $$
  select count(*) < 20 from public.saved_searches where user_id = (select auth.uid());
$$;

-- Permissions ------------------------------------------------------------------------

alter table public.safety_checks enable row level security;
alter table public.saved_searches enable row level security;
alter table public.search_matches enable row level security;
alter table public.price_tips enable row level security;
alter table public.notifications enable row level security;
revoke all on public.safety_checks, public.saved_searches, public.search_matches, public.price_tips, public.notifications from anon, authenticated;
grant all on public.safety_checks, public.saved_searches, public.search_matches, public.price_tips, public.notifications to service_role;
grant select on public.safety_checks, public.saved_searches, public.price_tips, public.notifications to authenticated;
grant insert (query, category, max_price_cents, size, brand), delete on public.saved_searches to authenticated;

revoke execute on all functions in schema private from public, anon;
revoke execute on function public.finish_listing_check(uuid, text, text[], text), public.approve_listing(uuid), public.finish_message_check(uuid, text, text[], text),
  public.save_price_tip(uuid, integer, integer), public.answer_price_tip(uuid, boolean), public.mark_alerts_read() from public, anon, authenticated;
grant execute on function public.finish_listing_check(uuid, text, text[], text), public.approve_listing(uuid), public.finish_message_check(uuid, text, text[], text),
  public.save_price_tip(uuid, integer, integer) to service_role;
grant execute on function public.answer_price_tip(uuid, boolean), public.mark_alerts_read() to authenticated;
grant execute on function private.can_save_search(), private.can_see_message_check(uuid) to authenticated;

drop policy "read listings" on public.listings;
create policy "read listings" on public.listings for select to authenticated
  using (seller_id = (select auth.uid()) or (status in ('active','reserved','sold') and not private.is_blocked(seller_id)));
drop policy "delete own open listing" on public.listings;
create policy "delete own open listing" on public.listings for delete to authenticated
  using (seller_id = (select auth.uid()) and status in ('draft','checking','held','active'));

create policy "read checks" on public.safety_checks for select to authenticated using (
  (listing_id is not null and exists (select 1 from public.listings l where l.id = listing_id)) or (message_id is not null and private.can_see_message_check(message_id)));
create policy "read own searches" on public.saved_searches for select to authenticated using (user_id = (select auth.uid()));
create policy "save a search" on public.saved_searches for insert to authenticated with check (user_id = (select auth.uid()) and private.can_save_search());
create policy "remove a search" on public.saved_searches for delete to authenticated using (user_id = (select auth.uid()));
create policy "read own tips" on public.price_tips for select to authenticated
  using (exists (select 1 from public.listings l where l.id = listing_id and l.seller_id = (select auth.uid())));
create policy "read own alerts" on public.notifications for select to authenticated using (user_id = (select auth.uid()));

alter publication supabase_realtime add table public.notifications, public.safety_checks;
