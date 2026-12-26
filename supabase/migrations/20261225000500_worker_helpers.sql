-- Helpers for the server's background worker.

-- Other sellers' listings that use the same photo. Up to 16 of 256 bits may differ, which allows for re-saving and resizing.
create function public.copied_photos(p_listing uuid) returns table (listing_id uuid)
language sql stable security definer set search_path = '' as $$
  select distinct other.listing_id from public.photo_fingerprints mine
  join public.listings l on l.id = mine.listing_id
  join public.photo_fingerprints other on other.listing_id <> mine.listing_id
  join public.listings o on o.id = other.listing_id and o.seller_id <> l.seller_id and o.created_at < l.created_at
  where mine.listing_id = p_listing
    and bit_count(('x' || mine.fingerprint)::bit(256) # ('x' || other.fingerprint)::bit(256)) <= 16;
$$;

-- Gives listings stuck in "checking" another chance, for example after the AI was down.
create function private.retry_stuck_listings() returns void
language sql security definer set search_path = '' as $$
  select private.add_job('process_listing', l.id) from public.listings l where l.status = 'checking'
    and not exists (select 1 from public.jobs j where j.target = l.id and j.status in ('queued','running'));
$$;
select cron.schedule('retry-stuck-listings', '*/10 * * * *', 'select private.retry_stuck_listings()');

-- Finished jobs are only useful for a while.
select cron.schedule('clear-old-jobs', '30 3 * * *', $$delete from public.jobs where status = 'done' and finished_at < now() - interval '14 days'$$);

revoke execute on function public.copied_photos(uuid), private.retry_stuck_listings() from public, anon, authenticated;
grant execute on function public.copied_photos(uuid) to service_role;
