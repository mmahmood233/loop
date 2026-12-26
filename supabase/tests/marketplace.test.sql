begin;
create extension if not exists pgtap with schema extensions;
select plan(30);
delete from public.listings; -- rolled back at the end, so local demo items survive

insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000000a','seller@example.test','{"display_name":"Sam"}'),
 ('00000000-0000-0000-0000-00000000000b','buyer@example.test','{"display_name":"Bea"}'),
 ('00000000-0000-0000-0000-00000000000c','other@example.test','{}');
create function pg_temp.act(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub','00000000-0000-0000-0000-00000000000'||u,'role','authenticated')::text, true);
$$;
grant usage on schema extensions to authenticated;

select is((select display_name from public.profiles where id::text like '%a'), 'Sam', 'signup creates a profile');
select is((select display_name from public.profiles where id::text like '%c'), 'New member', 'missing name gets a default');

set local role authenticated;
select pg_temp.act('a');
insert into public.listings (id,title,category,condition,price_cents) values ('10000000-0000-0000-0000-000000000001','Blue sneakers','sneakers','good',4000);
select throws_ok($$select set_listing_status('10000000-0000-0000-0000-000000000001','active')$$, 'photo_required', 'publishing needs a photo');
select throws_ok($$update public.listings set status='active'$$, '42501', null, 'status cannot be set directly');
select throws_ok($$insert into public.listing_photos(listing_id,path,position) values('10000000-0000-0000-0000-000000000001','someone-else/x.jpg',0)$$, '42501', null, 'photo path must be your own');

select pg_temp.act('b');
select is((select count(*)::int from public.listings), 0, 'drafts are private');

select pg_temp.act('a');
insert into public.listing_photos(listing_id,path,position) values('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a/x.jpg',0);
select lives_ok($$select set_listing_status('10000000-0000-0000-0000-000000000001','active')$$, 'publish works');
reset role;
select finish_listing_check('10000000-0000-0000-0000-000000000001','allow','{}','rules'); -- the server's check
set local role authenticated;
select throws_ok($$select set_listing_status('10000000-0000-0000-0000-000000000001','reserved')$$, 'reserve_by_accepting_offer', 'cannot reserve by hand');
select throws_ok($$select start_conversation('10000000-0000-0000-0000-000000000001')$$, 'own_listing', 'cannot message yourself');

select pg_temp.act('b');
select is((select count(*)::int from public.listings), 1, 'active listings are visible');
update public.listings set price_cents = 100;
select is((select price_cents from public.listings), 4000, 'buyers cannot change a price');
select set_config('t.b', start_conversation('10000000-0000-0000-0000-000000000001')::text, true);
select lives_ok($$insert into public.messages(conversation_id,body) values(current_setting('t.b')::uuid,'Hi')$$, 'buyer can message');
select throws_ok($$insert into public.messages(conversation_id,body,sender_id) values(current_setting('t.b')::uuid,'x','00000000-0000-0000-0000-00000000000a')$$, '42501', null, 'cannot fake the sender');
select throws_ok($$select make_offer(current_setting('t.b')::uuid, 5000)$$, 'invalid_amount', 'offer cannot exceed the price');
select set_config('t.ob', make_offer(current_setting('t.b')::uuid, 3000)::text, true);
select throws_ok($$select respond_to_offer(current_setting('t.ob')::uuid, true)$$, 'offer_not_found', 'buyer cannot accept their own offer');
select throws_ok($$insert into public.offers(conversation_id,amount_cents) values(current_setting('t.b')::uuid,100)$$, '42501', null, 'offers only through the function');

select pg_temp.act('c');
select is((select count(*)::int from public.messages), 0, 'outsiders cannot read messages');
select is((select count(*)::int from public.offers), 0, 'outsiders cannot read offers');
select throws_ok($$insert into public.messages(conversation_id,body) values(current_setting('t.b')::uuid,'spam')$$, '42501', null, 'outsiders cannot send messages');
select is((select count(*)::int from public.preferences), 1, 'preferences are private');
select set_config('t.c', start_conversation('10000000-0000-0000-0000-000000000001')::text, true);
select set_config('t.oc', make_offer(current_setting('t.c')::uuid, 3500)::text, true);

select pg_temp.act('a');
select respond_to_offer(current_setting('t.oc')::uuid, true);
select is((select status::text from public.listings), 'reserved', 'accepting reserves the listing');
select is((select status::text from public.offers where id=current_setting('t.ob')::uuid), 'declined', 'other offers are declined');
select throws_ok($$select respond_to_offer(current_setting('t.ob')::uuid, true)$$, 'offer_closed', 'cannot accept a second offer');
select set_listing_status('10000000-0000-0000-0000-000000000001','active');
select is((select status::text from public.offers where id=current_setting('t.oc')::uuid), 'declined', 'relisting cancels the accepted offer');
insert into public.blocks(blocked_id) values('00000000-0000-0000-0000-00000000000b');

select pg_temp.act('b');
select throws_ok($$insert into public.messages(conversation_id,body) values(current_setting('t.b')::uuid,'hello?')$$, '42501', null, 'blocked users cannot message');
select is((select count(*)::int from public.listings), 0, 'blocking hides listings');
delete from public.blocks;
select is((select count(*)::int from public.listings), 0, 'a blocked person cannot lift the block');
select pg_temp.act('a');
delete from public.blocks where blocked_id = '00000000-0000-0000-0000-00000000000b';
select pg_temp.act('b');
select is((select count(*)::int from public.listings), 1, 'unblocking shows listings again');

select pg_temp.act('c');
select delete_account();
reset role;
select is((select count(*)::int from auth.users where id::text like '00000000-0000-0000-0000-00000000000c'), 0, 'account deletion works');

set local role anon;
select throws_ok($$select * from public.listings$$, '42501', null, 'signed-out visitors have no access');
reset role;
select * from finish();
rollback;
