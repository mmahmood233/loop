-- New enum values can't be used in the migration that adds them, so they get their own file.
alter type public.listing_status add value if not exists 'checking' after 'draft';
alter type public.listing_status add value if not exists 'held' after 'checking';
