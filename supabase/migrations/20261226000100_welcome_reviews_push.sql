-- Welcome choices, profile pictures, photo search, photo tips, a review queue, and push notifications.

-- Welcome choices ---------------------------------------------------------------

alter table public.preferences
  add column categories public.listing_category[] not null default '{}' check (cardinality(categories) <= 15),
  add column welcomed_at timestamptz;
-- People who joined before the welcome screens existed don't need to see them.
update public.preferences set welcomed_at = now();
grant update (categories, welcomed_at) on public.preferences to authenticated;

create or replace function public.feed_input() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); past jsonb; items jsonb; likes jsonb; taste extensions.vector(768);
begin
  if me is null then raise exception 'not_signed_in'; end if;

    select jsonb_agg(to_jsonb(h) - 'at' - 'id' order by h.at desc) into past from (
      select l.id, l.title, l.category, l.brand, l.size, l.condition, l.price_cents, bool_or(s.saved) as saved, max(s.at) as at
      from (
        select listing_id, viewed_at as at, false as saved from public.views where user_id = me
        union all select listing_id, created_at, true from public.favourites where user_id = me
        union all select c.listing_id, max(o.created_at), true from public.conversations c join public.offers o on o.conversation_id = c.id where c.buyer_id = me group by 1
      ) s join public.listings l on l.id = s.listing_id
      group by l.id order by max(s.at) desc limit 50) h;
  -- With no history yet, the choices from the welcome screens stand in for it.
  select jsonb_build_object('categories', p.categories, 'brands', p.brands, 'sizes', p.sizes) into likes from public.preferences p
  where p.user_id = me and cardinality(p.categories) + cardinality(p.brands) + cardinality(p.sizes) > 0;
  if past is null and likes is null then return jsonb_build_object('history', '[]'::jsonb, 'items', '[]'::jsonb, 'likes', null); end if;
  -- The average look of saved items, or of viewed items when nothing is saved yet.
  select extensions.avg(e.embedding) into taste from public.favourites f join public.listing_embeddings e using (listing_id) where f.user_id = me;
  if taste is null then
    select extensions.avg(x.embedding) into taste from (select e.embedding from public.views v join public.listing_embeddings e using (listing_id)
      where v.user_id = me order by v.viewed_at desc limit 20) x;
  end if;
  with open as (
    select l.* from public.listings l
    where l.status = 'active' and l.seller_id <> me and not private.is_blocked(l.seller_id)
      and not exists (select 1 from public.favourites f where f.user_id = me and f.listing_id = l.id)
  ), picked as (
    (select id from open order by published_at desc limit 200)
    union
    (select o.id from open o join public.listing_embeddings e on e.listing_id = o.id
      where taste is not null order by e.embedding operator(extensions.<=>) taste limit 100)
  )
  select jsonb_agg(jsonb_build_object('id', o.id, 'seller_id', o.seller_id, 'title', o.title, 'category', o.category, 'brand', o.brand,
    'size', o.size, 'condition', o.condition, 'price_cents', o.price_cents,
    'seen', exists (select 1 from public.views v where v.user_id = me and v.listing_id = o.id)) order by o.published_at desc, o.id) into items
  from open o join picked using (id);
  return jsonb_build_object('history', coalesce(past, '[]'::jsonb), 'items', coalesce(items, '[]'::jsonb), 'likes', likes);
end $$;

-- Profile pictures ----------------------------------------------------------------

alter table public.profiles add constraint avatar_is_own check (avatar_path is null or avatar_path like id::text || '/%');
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/jpeg']);
create policy "upload own avatar" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "list own avatar" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "delete own avatar" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Search by photo ------------------------------------------------------------------

-- The AI service turns the photo into numbers, then calls this with the person's own token.
create function public.search_by_photo(p_embedding extensions.vector(768), p_category public.listing_category default null)
returns table (id uuid)
language sql stable security definer set search_path = '' as $$
  select l.id
  from public.listing_embeddings e join public.listings l on l.id = e.listing_id
  where l.status = 'active' and l.seller_id <> (select auth.uid()) and not private.is_blocked(l.seller_id)
    and (p_category is null or l.category = p_category)
  order by e.embedding operator(extensions.<=>) p_embedding limit 20;
$$;

-- Photo tips --------------------------------------------------------------------------

alter table public.notifications drop constraint notifications_kind_check, add constraint notifications_kind_check
  check (kind in ('search_match','price_tip','photo_tip','listing_held','listing_approved','listing_rejected'));

create table public.photo_tips (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings on delete cascade,
  reasons text[] not null check (cardinality(reasons) > 0 and reasons <@ array['dark','blurry','few_photos']),
  status text not null default 'open' check (status in ('open','used','dismissed')),
  created_at timestamptz not null default now()
);
create unique index photo_tips_one_open on public.photo_tips (listing_id) where status = 'open';
create index photo_tips_listing on public.photo_tips (listing_id, created_at desc);

create function public.save_photo_tip(p_listing uuid, p_reasons text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare owner uuid;
begin
  select seller_id into owner from public.listings where id = p_listing and status = 'active' for update;
  if not found then return; end if;
  insert into public.photo_tips (listing_id, reasons) values (p_listing, p_reasons) on conflict (listing_id) where status = 'open' do nothing;
  if found then insert into public.notifications (user_id, kind, listing_id) values (owner, 'photo_tip', p_listing); end if;
end $$;

create function public.dismiss_photo_tip(p_tip uuid) returns void
language sql security definer set search_path = '' as $$
  update public.photo_tips t set status = 'dismissed' from public.listings l
  where t.id = p_tip and t.status = 'open' and l.id = t.listing_id and l.seller_id = (select auth.uid());
$$;

create or replace function private.queue_price_tips() returns void
language sql security definer set search_path = '' as $$
  select private.add_job('price_tip', l.id) from public.listings l
  where l.status = 'active' and l.published_at < now() - interval '14 days'
    and not exists (select 1 from public.price_tips t where t.listing_id = l.id and (t.status = 'open' or t.created_at > now() - interval '14 days'))
    and not exists (select 1 from public.photo_tips t where t.listing_id = l.id and (t.status = 'open' or t.created_at > now() - interval '14 days'));
$$;

-- Adds a photo to an item that is already for sale, or swaps its first photo, then checks the item again.
-- Returns the path of the photo that was replaced, so the app can delete the file.
create function public.add_photo(p_listing uuid, p_path text, p_replace_first boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare l public.listings; me uuid := (select auth.uid()); old text; place smallint := 0;
begin
  select * into l from public.listings where id = p_listing and seller_id = me for update;
  if not found then raise exception 'listing_not_found'; end if;
  if l.status <> 'active' then raise exception 'listing_unavailable'; end if;
  if p_path is null or p_path not like me::text || '/' || p_listing::text || '/%'
    or not exists (select 1 from storage.objects where bucket_id = 'listing-photos' and name = p_path) then raise exception 'photo_required'; end if;
  if p_replace_first then
    delete from public.listing_photos where listing_id = p_listing and position = 0 returning path into old;
  else
    select min(n) into place from generate_series(0, 3) n where not exists (select 1 from public.listing_photos where listing_id = p_listing and position = n);
    if place is null then raise exception 'too_many_photos'; end if;
  end if;
  insert into public.listing_photos (listing_id, path, position) values (p_listing, p_path, place);
  update public.photo_tips set status = 'used' where listing_id = p_listing and status = 'open';
  perform private.add_job('process_listing', p_listing);
  return old;
end $$;

-- Review queue ---------------------------------------------------------------------------
-- Reviewers are added in the database: insert into moderators values ('<user id>');

create table public.moderators (user_id uuid primary key references public.profiles on delete cascade);
alter table public.reports add column resolved_at timestamptz;
create index reports_open on public.reports (listing_id) where resolved_at is null;

create function private.is_moderator() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.moderators where user_id = (select auth.uid()));
$$;

-- Held items nobody has decided on yet, and items for sale that people reported.
create function public.review_queue() returns table (listing_id uuid, held boolean, reasons text[], reports integer, since timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_moderator() then raise exception 'not_allowed'; end if;
  return query
    select l.id, l.status = 'held',
      array(select distinct x from unnest(coalesce(c.reasons, '{}') || coalesce(r.why, '{}')) x order by x),
      coalesce(r.people, 0), coalesce(least(r.first, case when l.status = 'held' then c.created_at end), l.created_at)
    from public.listings l
    left join public.safety_checks c on c.listing_id = l.id
    left join (select p.listing_id as id, count(distinct p.reporter_id)::int as people, min(p.created_at) as first,
        array_agg(distinct 'reported_' || p.reason) as why
      from public.reports p where p.resolved_at is null group by 1) r on r.id = l.id
    where l.seller_id <> (select auth.uid())
      and ((l.status = 'held' and c.checked_by is distinct from 'person') or (l.status = 'active' and r.people > 0))
    order by 5 limit 100;
end $$;

create function public.review_listing(p_listing uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare l public.listings; why text[];
begin
  if not private.is_moderator() then raise exception 'not_allowed'; end if;
  select * into l from public.listings where id = p_listing for update;
  if not found or p_approve is null or l.status not in ('held','active') then raise exception 'listing_unavailable'; end if;
  if l.seller_id = (select auth.uid()) then raise exception 'own_listing'; end if;
  select reasons into why from public.safety_checks where listing_id = p_listing;
  why := coalesce(why, '{}');
  if p_approve then
    perform public.finish_listing_check(p_listing, 'allow', why, 'person');
    if l.status = 'held' then insert into public.notifications (user_id, kind, listing_id) values (l.seller_id, 'listing_approved', p_listing); end if;
  else
    if exists (select 1 from public.reports where listing_id = p_listing and resolved_at is null) then why := array_append(array_remove(why, 'reported'), 'reported'); end if;
    insert into public.safety_checks (listing_id, result, reasons, checked_by) values (p_listing, 'hold', why, 'person')
    on conflict (listing_id) do update set result = 'hold', reasons = excluded.reasons, checked_by = 'person', created_at = now();
    update public.listings set status = 'held' where id = p_listing;
    insert into public.notifications (user_id, kind, listing_id) values (l.seller_id, 'listing_rejected', p_listing);
  end if;
  update public.reports set resolved_at = now() where listing_id = p_listing and resolved_at is null;
end $$;

-- Push notifications -----------------------------------------------------------------------

create table public.devices (
  token text primary key check (token ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{5,80}\]$'),
  user_id uuid not null references public.profiles on delete cascade,
  created_at timestamptz not null default now()
);
create index devices_user on public.devices (user_id);

-- A phone belongs to whoever signed in on it last.
create function public.register_device(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'not_signed_in'; end if;
  insert into public.devices (token, user_id) values (p_token, (select auth.uid()))
  on conflict (token) do update set user_id = excluded.user_id, created_at = now();
end $$;

create function public.remove_device(p_token text) returns void
language sql security definer set search_path = '' as $$
  delete from public.devices where token = p_token and user_id = (select auth.uid());
$$;

alter table public.jobs drop constraint jobs_kind_check, add constraint jobs_kind_check
  check (kind in ('process_listing','check_message','price_tip','push_alert','push_message'));

create function private.queue_alert_push() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.read_at is null and exists (select 1 from public.devices where user_id = new.user_id) then perform private.add_job('push_alert', new.id); end if;
  return new;
end $$;
create trigger queue_alert_push after insert or update of item_count on public.notifications for each row execute function private.queue_alert_push();

create function private.queue_message_push() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.conversations c join public.devices d on d.user_id = case when c.buyer_id = new.sender_id then c.seller_id else c.buyer_id end
    where c.id = new.conversation_id) then perform private.add_job('push_message', new.id); end if;
  return new;
end $$;
create trigger queue_message_push after insert on public.messages for each row execute function private.queue_message_push();

-- What to send and where, or null when it was already read. Message text stays off the lock screen.
create function public.push_details(p_kind text, p_target uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare who uuid; heading text; body text; url text;
begin
  if p_kind = 'push_message' then
    select r.id, s.display_name, case when m.offer_id is null then 'Sent you a message about ' else m.body || ' for ' end || l.title, '/chat/' || c.id
    into who, heading, body, url
    from public.messages m join public.conversations c on c.id = m.conversation_id join public.listings l on l.id = c.listing_id
    join public.profiles s on s.id = m.sender_id
    join public.profiles r on r.id = case when c.buyer_id = m.sender_id then c.seller_id else c.buyer_id end
    where m.id = p_target and m.created_at > case when c.buyer_id = r.id then c.buyer_read_at else c.seller_read_at end;
  else
    select n.user_id, case n.kind when 'search_match' then case when n.item_count > 1 then n.item_count || ' new matches' else 'New match' end
        when 'price_tip' then 'A price tip for you' when 'photo_tip' then 'A photo tip for you'
        when 'listing_held' then 'Your item is under review' when 'listing_approved' then 'Your item is live' else 'Your item wasn’t approved' end,
      l.title, '/listing/' || l.id
    into who, heading, body, url
    from public.notifications n join public.listings l on l.id = n.listing_id where n.id = p_target and n.read_at is null;
  end if;
  if who is null then return null; end if;
  return jsonb_build_object('title', heading, 'body', body, 'url', url, 'tokens', (select coalesce(jsonb_agg(token), '[]') from public.devices where user_id = who));
end $$;

-- Permissions --------------------------------------------------------------------------------

alter table public.photo_tips enable row level security;
alter table public.moderators enable row level security;
alter table public.devices enable row level security;
revoke all on public.photo_tips, public.moderators, public.devices from anon, authenticated;
grant all on public.photo_tips, public.moderators, public.devices to service_role;
grant select on public.photo_tips, public.moderators to authenticated;
create policy "read own photo tips" on public.photo_tips for select to authenticated
  using (exists (select 1 from public.listings l where l.id = listing_id and l.seller_id = (select auth.uid())));
create policy "see own reviewer role" on public.moderators for select to authenticated using (user_id = (select auth.uid()));

drop policy "read listings" on public.listings;
create policy "read listings" on public.listings for select to authenticated
  using (seller_id = (select auth.uid()) or (status in ('active','reserved','sold') and not private.is_blocked(seller_id))
    or (status = 'held' and (select private.is_moderator())));

revoke execute on all functions in schema private from public, anon;
grant execute on function private.is_moderator() to authenticated;
revoke execute on function public.search_by_photo(extensions.vector, public.listing_category), public.save_photo_tip(uuid, text[]), public.dismiss_photo_tip(uuid),
  public.add_photo(uuid, text, boolean), public.review_queue(), public.review_listing(uuid, boolean), public.register_device(text), public.remove_device(text),
  public.push_details(text, uuid) from public, anon, authenticated;
grant execute on function public.search_by_photo(extensions.vector, public.listing_category), public.dismiss_photo_tip(uuid), public.add_photo(uuid, text, boolean),
  public.review_queue(), public.review_listing(uuid, boolean), public.register_device(text), public.remove_device(text) to authenticated;
grant execute on function public.save_photo_tip(uuid, text[]), public.push_details(text, uuid) to service_role;
