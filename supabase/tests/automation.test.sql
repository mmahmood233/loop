begin;
create extension if not exists pgtap with schema extensions;
select plan(45);
delete from public.listings; -- rolled back at the end, so local demo items survive
delete from public.jobs;

insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000000a','seller@example.test','{"display_name":"Sam"}'),
 ('00000000-0000-0000-0000-00000000000b','buyer@example.test','{"display_name":"Bea"}'),
 ('00000000-0000-0000-0000-00000000000c','other@example.test','{}');
create function pg_temp.act(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub','00000000-0000-0000-0000-00000000000'||u,'role','authenticated')::text, true);
$$;
create function pg_temp.item(n int) returns uuid language sql as $$ select ('10000000-0000-0000-0000-00000000000'||n)::uuid $$;
grant usage on schema extensions to authenticated, service_role;

-- Publishing goes through a check
set local role authenticated;
select pg_temp.act('a');
insert into public.listings (id,title,category,brand,size,condition,price_cents) values
  (pg_temp.item(1),'Blue runner','sneakers','Nike','9','good',4000), (pg_temp.item(2),'Red runner','sneakers','Nike','9','good',4500), (pg_temp.item(3),'Black coat','coat',null,'M','good',9000);
insert into public.listing_photos(listing_id,path,position) select pg_temp.item(n),'00000000-0000-0000-0000-00000000000a/'||n||'.jpg',0 from generate_series(1,3) n;
select set_listing_status(pg_temp.item(1),'active');
select is((select status::text from listings where id=pg_temp.item(1)), 'checking', 'publishing starts a check');
select throws_ok($$select set_listing_status(pg_temp.item(1),'active')$$, 'listing_being_checked', 'a seller cannot skip the check');
select throws_ok($$select set_listing_status(pg_temp.item(2),'held')$$, 'not_allowed', 'server statuses cannot be set by hand');
select throws_ok($$select finish_listing_check(pg_temp.item(1),'allow','{}','person')$$, '42501', null, 'a seller cannot approve their own item');
select throws_ok($$select approve_listing(pg_temp.item(1))$$, '42501', null, 'approving is for the server only');
select throws_ok($$select * from claim_jobs(5)$$, '42501', null, 'jobs are for the server only');
select throws_ok($$select * from jobs$$, '42501', null, 'the queue is private');

select pg_temp.act('b');
select is((select count(*)::int from listings), 0, 'items being checked are hidden');
insert into public.saved_searches(category,brand,max_price_cents) values ('sneakers','nike',4200);
insert into public.saved_searches(category,brand) values ('sneakers','nike');
insert into public.saved_searches(query) values ('coat');
select throws_ok($$insert into public.saved_searches(category,brand) values ('sneakers','nike')$$, '23505', null, 'the same search is saved once');
select throws_ok($$insert into public.saved_searches(category) values (null)$$, '23514', null, 'an empty search cannot be saved');
select throws_ok($$insert into public.saved_searches(category,user_id) values ('coat','00000000-0000-0000-0000-00000000000c')$$, '42501', null, 'cannot save a search for someone else');

-- Queue
reset role;
select is((select count(*)::int from jobs where kind='process_listing' and target=pg_temp.item(1)), 1, 'one job per publish');
set local role service_role;
select is((select count(*)::int from claim_jobs(10)), 1, 'the server can claim the job');
select is((select count(*)::int from claim_jobs(10)), 0, 'a running job is not claimed twice');
select finish_job(id,'boom') from jobs where target=pg_temp.item(1);
select is((select status||attempts from jobs where target=pg_temp.item(1)), 'queued1', 'a failed job is tried again');
update jobs set status='running', attempts=3 where target=pg_temp.item(1);
select finish_job(id,'boom') from jobs where target=pg_temp.item(1);
select is((select status from jobs where target=pg_temp.item(1)), 'failed', 'it stops after three tries');
reset role;
select private.retry_stuck_listings();
select is((select count(*)::int from jobs where target=pg_temp.item(1) and status='queued'), 1, 'stuck items are picked up later');

-- Alerts
set local role service_role;
select is(finish_listing_check(pg_temp.item(1),'allow','{}','rules'), 'active', 'a clean item goes live');
reset role; set local role authenticated;
select pg_temp.act('b');
select is((select count(*)::int from notifications), 2, 'both matching searches send an alert');
select pg_temp.act('c');
select is((select count(*)::int from notifications), 0, 'alerts are private');
select is((select count(*)::int from saved_searches), 0, 'saved searches are private');
select pg_temp.act('a');
select set_listing_status(pg_temp.item(2),'active');
reset role;
select finish_listing_check(pg_temp.item(2),'allow','{}','rules');
select finish_listing_check(pg_temp.item(2),'allow','{}','rules');
set local role authenticated; select pg_temp.act('b');
select is((select count(*)::int from notifications), 2, 'a second match joins the unread alert');
select is((select max(item_count) from notifications), 2, 'and is counted once');
select mark_alerts_read();
select is((select count(*)::int from notifications where read_at is null), 0, 'alerts can be marked as read');

-- Holds
select pg_temp.act('a');
select set_listing_status(pg_temp.item(3),'active');
reset role;
select is(finish_listing_check(pg_temp.item(3),'hold','{replica}','rules'), 'held', 'a risky item is held');
set local role authenticated; select pg_temp.act('b');
select is((select count(*)::int from listings where id=pg_temp.item(3)), 0, 'held items are hidden');
select is((select count(*)::int from notifications where listing_id=pg_temp.item(3)), 0, 'held items send no alerts');
select is((select count(*)::int from safety_checks where listing_id=pg_temp.item(3)), 0, 'the reason is private');
select pg_temp.act('a');
select is((select reasons[1] from safety_checks where listing_id=pg_temp.item(3)), 'replica', 'the seller can see why');
reset role;
select is(finish_listing_check(pg_temp.item(3),'allow','{}','rules'), 'held', 'only a person can release it');
select is(approve_listing(pg_temp.item(3)), 'active', 'a person can release it');
select is(finish_listing_check(pg_temp.item(3),'hold','{replica}','rules'), 'active', 'an approval stands for the same reason');
select is(finish_listing_check(pg_temp.item(3),'hold','{copied_photo}','rules'), 'held', 'a new reason holds it again');

-- Messages
set local role authenticated; select pg_temp.act('b');
select set_config('t.c', start_conversation(pg_temp.item(1))::text, true);
insert into messages(conversation_id,body) values(current_setting('t.c')::uuid,'pay me on venmo');
reset role;
select is((select count(*)::int from jobs where kind='check_message'), 1, 'new messages are checked');
select finish_message_check(id,'warn','{off_app_payment}','rules') from messages;
set local role authenticated; select pg_temp.act('b');
select is((select count(*)::int from safety_checks where message_id is not null), 0, 'the sender is not told');
select pg_temp.act('a');
select is((select count(*)::int from safety_checks where message_id is not null), 1, 'the other person is warned');

-- Price tips
reset role;
update listings set published_at = now() - interval '15 days' where id=pg_temp.item(1);
select private.queue_price_tips();
select is((select count(*)::int from jobs where kind='price_tip'), 1, 'only items unsold for 14 days get a tip');
select save_price_tip(pg_temp.item(1),3600,3500);
select save_price_tip(pg_temp.item(1),3000,3500);
set local role authenticated; select pg_temp.act('b');
select is((select count(*)::int from price_tips), 0, 'tips are private');
select throws_ok($$select answer_price_tip((select id from price_tips),true)$$, 'tip_not_found', 'others cannot use a tip');
select pg_temp.act('a');
select is((select count(*)::int from price_tips), 1, 'one open tip at a time');
select answer_price_tip((select id from price_tips),true);
select is((select price_cents from listings where id=pg_temp.item(1)), 3600, 'using a tip lowers the price');

-- Feed and similar items
reset role;
update listings set status='active' where id=pg_temp.item(3);
insert into listing_embeddings(listing_id,embedding,model) select pg_temp.item(n), ('['||array_to_string(array_fill((case n when 3 then -1 else 1 end)::int,array[768]),',')||']')::extensions.vector, 't' from generate_series(1,3) n;
set local role authenticated; select pg_temp.act('b');
select is((feed_input()->'items'), '[]'::jsonb, 'no history means no personal feed');
select record_view(pg_temp.item(1));
select is(jsonb_array_length(feed_input()->'history'), 1, 'viewed items shape the feed');
select is((select array_agg(id) from similar_listings(pg_temp.item(1))), array[pg_temp.item(2),pg_temp.item(3)], 'similar items come closest first');
select pg_temp.act('c');
select is((select count(*)::int from views), 0, 'views are private');
reset role;
select * from finish();
rollback;
