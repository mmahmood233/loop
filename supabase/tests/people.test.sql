begin;
create extension if not exists pgtap with schema extensions;
select plan(38);
delete from public.listings; -- rolled back at the end, so local demo items survive
delete from public.jobs;
delete from public.moderators;

insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000000a','seller@example.test','{"display_name":"Sam"}'),
 ('00000000-0000-0000-0000-00000000000b','buyer@example.test','{"display_name":"Bea"}'),
 ('00000000-0000-0000-0000-00000000000c','reviewer@example.test','{"display_name":"Rae"}');
create function pg_temp.act(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub','00000000-0000-0000-0000-00000000000'||u,'role','authenticated')::text, true);
$$;
create function pg_temp.person(u text) returns uuid language sql as $$ select ('00000000-0000-0000-0000-00000000000'||u)::uuid $$;
create function pg_temp.item(n int) returns uuid language sql as $$ select ('10000000-0000-0000-0000-00000000000'||n)::uuid $$;
grant usage on schema extensions to authenticated, service_role;
insert into public.moderators values (pg_temp.person('c'));
insert into public.listings (id,seller_id,title,category,brand,size,condition,price_cents,status,published_at) values
  (pg_temp.item(1),pg_temp.person('a'),'Blue runner','sneakers','Nike','9','good',4000,'active',now()),
  (pg_temp.item(2),pg_temp.person('a'),'Black coat','coat',null,'M','good',9000,'held',null),
  (pg_temp.item(3),pg_temp.person('a'),'Red dress','dress',null,'M','good',3000,'active',now());
insert into public.listing_photos(listing_id,path,position) select pg_temp.item(n),pg_temp.person('a')||'/'||pg_temp.item(n)||'/one.jpg',0 from generate_series(1,3) n;
insert into public.safety_checks(listing_id,result,reasons,checked_by) values (pg_temp.item(2),'hold','{replica}','ai');

-- Welcome choices
set local role authenticated;
select pg_temp.act('b');
select is((select welcomed_at from preferences), null, 'a new person has not seen the welcome screens');
select is(feed_input()->'items', '[]', 'no choices and no history means no personal feed');
update preferences set categories='{sneakers}', sizes='{9}', brands='{Nike}', welcomed_at=now();
select is(feed_input()->'likes'->'categories', '["sneakers"]', 'choices reach the feed');
select is(jsonb_array_length(feed_input()->'items'), 2, 'the feed gets the items for sale');
select is((select count(*)::int from preferences), 1, 'other people’s choices are private');

-- Profile pictures
select lives_ok($$update profiles set avatar_path=pg_temp.person('b')||'/me.jpg' where id=pg_temp.person('b')$$, 'own picture');
select throws_ok($$update profiles set avatar_path=pg_temp.person('a')||'/me.jpg' where id=pg_temp.person('b')$$, '23514', null, 'cannot use someone else’s file');

-- Photo search
reset role;
insert into public.listing_embeddings(listing_id,embedding,model) select pg_temp.item(n), array_agg(case when i=n then 1 else 0 end order by i)::real[]::extensions.vector, 'test' from generate_series(1,3) n, generate_series(1,768) i group by n;
set local role authenticated;
select is((select id from search_by_photo((select array_agg(case when i=3 then 1 else 0 end order by i)::real[]::extensions.vector from generate_series(1,768) i)) limit 1), pg_temp.item(3), 'the closest item comes first');
select is((select count(*)::int from search_by_photo((select array_agg(case when i=3 then 1 else 0 end order by i)::real[]::extensions.vector from generate_series(1,768) i))), 2, 'held items stay hidden');
select is((select id from search_by_photo((select array_agg(case when i=3 then 1 else 0 end order by i)::real[]::extensions.vector from generate_series(1,768) i),'sneakers')), pg_temp.item(1), 'a category narrows it');

-- Review queue
select throws_ok('select * from review_queue()', 'not_allowed', 'the queue is for reviewers');
select throws_ok($$select review_listing(pg_temp.item(2),true)$$, 'not_allowed', 'only reviewers can decide');
select throws_ok($$insert into moderators values (pg_temp.person('b'))$$, '42501', null, 'nobody can make themselves a reviewer');
select is((select count(*)::int from listings where id=pg_temp.item(2)), 0, 'others cannot see a held item');
insert into reports(listing_id,reported_user_id,reason) values (pg_temp.item(3),pg_temp.person('a'),'scam'),(pg_temp.item(3),pg_temp.person('a'),'scam');
select pg_temp.act('c');
select is((select count(*)::int from listings where id=pg_temp.item(2)), 1, 'a reviewer can see it');
select is((select array_agg(listing_id order by listing_id) from review_queue()), array[pg_temp.item(2),pg_temp.item(3)], 'held and reported items are queued');
select is((select reports from review_queue() where listing_id=pg_temp.item(3)), 1, 'one person reporting twice counts once');
select review_listing(pg_temp.item(2),true);
select review_listing(pg_temp.item(3),false);
select is((select count(*)::int from review_queue()), 0, 'decided items leave the queue');
select is((select status::text from listings where id=pg_temp.item(2)), 'active', 'approved items go live');
select is((select status::text from listings where id=pg_temp.item(3)), 'held', 'rejected items are taken down');
select pg_temp.act('a');
select is((select array_agg(kind order by kind) from notifications), array['listing_approved','listing_rejected'], 'the seller hears about both');
select throws_ok($$select set_listing_status(pg_temp.item(3),'active')$$, 'listing_being_checked', 'a rejected item cannot be put back');
reset role;
select is(finish_listing_check(pg_temp.item(2),'hold','{replica}','ai'), 'active', 'a later check respects the approval');

-- Photo tips and new photos
select save_photo_tip(pg_temp.item(1),'{dark}');
insert into storage.objects(bucket_id,name) select 'listing-photos', pg_temp.person('a')||'/'||pg_temp.item(1)||'/'||f from unnest(array['two.jpg','three.jpg']) f;
set local role authenticated;
select pg_temp.act('b');
select is((select count(*)::int from photo_tips), 0, 'tips are private');
select throws_ok($$select add_photo(pg_temp.item(1),pg_temp.person('b')||'/x.jpg')$$, 'listing_not_found', 'only the seller can add photos');
select pg_temp.act('a');
select throws_ok($$select add_photo(pg_temp.item(1),pg_temp.person('a')||'/'||pg_temp.item(1)||'/missing.jpg')$$, 'photo_required', 'the file must exist');
select is(add_photo(pg_temp.item(1),pg_temp.person('a')||'/'||pg_temp.item(1)||'/two.jpg'), null, 'a photo can be added');
select is(add_photo(pg_temp.item(1),pg_temp.person('a')||'/'||pg_temp.item(1)||'/three.jpg',true), pg_temp.person('a')||'/'||pg_temp.item(1)||'/one.jpg', 'the first photo can be swapped');
select is((select array_agg(right(path,9) order by position) from listing_photos where listing_id=pg_temp.item(1)), array['three.jpg','1/two.jpg'], 'photos keep their order');
select is((select status from photo_tips), 'used', 'adding a photo closes the tip');
reset role;
select is((select count(*)::int from jobs where kind='process_listing' and target=pg_temp.item(1) and status='queued'), 1, 'new photos are checked');

-- Push notifications
set local role authenticated;
select throws_ok($$select register_device('nonsense')$$, '23514', null, 'tokens must look like tokens');
select register_device('ExponentPushToken[abcdefghij]');
select throws_ok('select * from devices', '42501', null, 'tokens are private');
select pg_temp.act('b');
select set_config('test.chat', start_conversation(pg_temp.item(1))::text, true);
insert into messages(conversation_id,body) values (current_setting('test.chat')::uuid,'Is it still available?');
reset role;
-- now() is fixed inside a transaction, so make the message newer than the last read.
update messages set created_at = now() + interval '1 second';
select is((select count(*)::int from jobs where kind='push_message'), 1, 'a message queues a push');
select is((select push_details('push_message',id)->>'title' from messages), 'Bea', 'the push names the sender');
select unalike((select push_details('push_message',id)::text from messages), '%still available%', 'message text stays off the lock screen');
update conversations set seller_read_at = now() + interval '1 minute';
select is((select push_details('push_message',id) from messages), null, 'nothing is sent once it was read');
set local role authenticated;
select pg_temp.act('b');
select register_device('ExponentPushToken[abcdefghij]');
reset role;
select is((select user_id from devices), pg_temp.person('b'), 'a phone follows whoever signed in last');
select * from finish();
rollback;
