-- Stage 3: similar items, the personal feed, and the job queue that prepares listings for both.

create extension if not exists vector with schema extensions;

-- Photo embeddings and fingerprints. Only the server writes or reads these directly.
create table public.listing_embeddings (
  listing_id uuid primary key references public.listings on delete cascade,
  embedding extensions.vector(768) not null,
  model text not null,
  created_at timestamptz not null default now()
);
create index listing_embeddings_near on public.listing_embeddings using hnsw (embedding extensions.vector_cosine_ops);

create table public.photo_fingerprints (
  photo_id uuid primary key references public.listing_photos on delete cascade,
  listing_id uuid not null references public.listings on delete cascade,
  fingerprint text not null
);
create index photo_fingerprints_listing on public.photo_fingerprints (listing_id);
create index photo_fingerprints_value on public.photo_fingerprints (fingerprint);

-- What each person looked at. One row per person and item, so opening it twice doesn't count twice.
create table public.views (
  user_id uuid not null default auth.uid() references public.profiles on delete cascade,
  listing_id uuid not null references public.listings on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (user_id, listing_id)
);
create index views_recent on public.views (user_id, viewed_at desc);
create index views_listing on public.views (listing_id);

create function public.record_view(p_listing uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null or not exists (select 1 from public.listings
    where id = p_listing and seller_id <> me and status in ('active','reserved','sold') and not private.is_blocked(seller_id)) then return; end if;
  insert into public.views (user_id, listing_id) values (me, p_listing)
  on conflict (user_id, listing_id) do update set viewed_at = now();
end $$;

create function public.clear_views() returns void
language sql security definer set search_path = '' as $$
  delete from public.views where user_id = (select auth.uid());
$$;

-- Ids only. The app then reads the items with the user's own permissions.
-- Prefers the same category, but fills up with other look-alikes when there are too few.
create function public.similar_listings(p_listing uuid, p_count integer default 10) returns table (id uuid)
language sql stable security definer set search_path = '' as $$
  with this as (
    select l.id, l.seller_id, l.category, e.embedding from public.listings l join public.listing_embeddings e on e.listing_id = l.id
    where l.id = p_listing and (l.seller_id = (select auth.uid()) or (l.status in ('active','reserved','sold') and not private.is_blocked(l.seller_id)))
  )
  select l.id from this
  join public.listing_embeddings e on e.listing_id <> this.id
  join public.listings l on l.id = e.listing_id
  where l.status = 'active' and l.seller_id <> (select auth.uid()) and not private.is_blocked(l.seller_id)
  order by (l.category <> this.category), e.embedding operator(extensions.<=>) this.embedding
  limit least(greatest(p_count, 1), 20);
$$;

-- Everything the feed ranker needs for the signed-in person: what they looked at or saved, and items they could see next.
create function public.feed_input() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); past jsonb; items jsonb; taste extensions.vector(768);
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
  if past is null then return jsonb_build_object('history', '[]'::jsonb, 'items', '[]'::jsonb); end if;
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
  return jsonb_build_object('history', past, 'items', coalesce(items, '[]'::jsonb));
end $$;

-- Job queue ------------------------------------------------------------------
-- Every job can safely run twice. A job is tried three times, then kept as failed.

create table public.jobs (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('process_listing','check_message','price_tip')),
  target uuid not null,
  status text not null default 'queued' check (status in ('queued','running','done','failed')),
  attempts smallint not null default 0,
  run_after timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  error text,
  created_at timestamptz not null default now()
);
create unique index jobs_one_waiting on public.jobs (kind, target) where status = 'queued';
create index jobs_waiting on public.jobs (run_after, id) where status in ('queued','running');

create function private.add_job(p_kind text, p_target uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.jobs (kind, target) values (p_kind, p_target)
  on conflict (kind, target) where status = 'queued' do nothing;
$$;

-- A listing is processed when it is submitted, when it goes live without having been processed,
-- and again when its details change.
create function private.on_listing_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (new.status = 'checking' and (tg_op = 'INSERT' or old.status <> 'checking'))
    or (new.status = 'active' and (tg_op = 'INSERT'
      or (new.title, new.description, new.price_cents, new.brand, new.category) is distinct from (old.title, old.description, old.price_cents, old.brand, old.category)
      or not exists (select 1 from public.listing_embeddings where listing_id = new.id)))
  then perform private.add_job('process_listing', new.id); end if;
  return new;
end $$;
create trigger on_listing_change after insert or update on public.listings for each row execute function private.on_listing_change();

create function public.claim_jobs(p_limit integer default 10) returns setof public.jobs
language sql security definer set search_path = '' as $$
  update public.jobs set status = 'running', attempts = attempts + 1, started_at = now()
  where id in (
    select id from public.jobs
    where run_after <= now() and (status = 'queued' or (status = 'running' and started_at < now() - interval '5 minutes'))
    order by run_after, id limit p_limit for update skip locked)
  returning *;
$$;

create function public.finish_job(p_job bigint, p_error text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare j public.jobs;
begin
  select * into j from public.jobs where id = p_job and status = 'running' for update;
  if not found then return; end if;
  if p_error is null then
    update public.jobs set status = 'done', finished_at = now(), error = null where id = j.id;
  elsif j.attempts >= 3 then
    update public.jobs set status = 'failed', finished_at = now(), error = left(p_error, 300) where id = j.id;
  elsif exists (select 1 from public.jobs where kind = j.kind and target = j.target and status = 'queued') then
    -- A newer job for the same thing is already waiting.
    update public.jobs set status = 'done', finished_at = now(), error = left(p_error, 300) where id = j.id;
  else
    update public.jobs set status = 'queued', error = left(p_error, 300), run_after = now() + (interval '20 seconds' * j.attempts * j.attempts) where id = j.id;
  end if;
end $$;

-- Permissions ----------------------------------------------------------------

alter table public.listing_embeddings enable row level security;
alter table public.photo_fingerprints enable row level security;
alter table public.views enable row level security;
alter table public.jobs enable row level security;
revoke all on public.listing_embeddings, public.photo_fingerprints, public.views, public.jobs from anon, authenticated;
grant all on public.listing_embeddings, public.photo_fingerprints, public.views, public.jobs to service_role;
grant select on public.views to authenticated;
create policy "read own views" on public.views for select to authenticated using (user_id = (select auth.uid()));

revoke execute on function public.record_view(uuid), public.clear_views(), public.similar_listings(uuid, integer), public.feed_input(),
  public.claim_jobs(integer), public.finish_job(bigint, text), private.add_job(text, uuid) from public, anon, authenticated;
grant execute on function public.record_view(uuid), public.clear_views(), public.similar_listings(uuid, integer), public.feed_input() to authenticated;
grant execute on function public.claim_jobs(integer), public.finish_job(bigint, text) to service_role;
