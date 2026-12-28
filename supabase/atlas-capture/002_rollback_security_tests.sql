-- Run after migration in a disposable transaction. Do not commit test fixtures.
begin;
-- Run inside a transaction; synthetic account and test product are rolled back.
insert into auth.users(id,aud,role,email) values('eae10000-0000-4000-8000-000000000001','authenticated','authenticated','atlas-test@example.invalid');
insert into atlas_capture_private.members(user_id,active) values('eae10000-0000-4000-8000-000000000001',true);
set local role authenticated;
select set_config('request.jwt.claim.sub','eae10000-0000-4000-8000-000000000001',true);
do $test$
declare q numeric; r jsonb; replay jsonb; n integer; denied boolean;
begin
  q:=public.atlas_capture_quote(150);
  if q is null or q<150 then raise exception 'quote failed'; end if;
  if not public.atlas_capture_can_upload('atlas/eae10000-0000-4000-8000-000000000001/eae20000-0000-4000-8000-000000000001/1.jpg') then raise exception 'valid photo path denied'; end if;
  if public.atlas_capture_can_upload('atlas/other/eae20000-0000-4000-8000-000000000001/1.jpg') or public.atlas_capture_can_upload('products/a.jpg') then raise exception 'foreign path allowed'; end if;
  r:=public.atlas_capture_register('eae20000-0000-4000-8000-000000000001','ATLAS ROLLBACK TEST eae20001','Test',100,150,q,1,array[]::text[]);
  if (r->>'replayed')::boolean or r->>'code' is null then raise exception 'create failed'; end if;
  replay:=public.atlas_capture_register('eae20000-0000-4000-8000-000000000001','ATLAS ROLLBACK TEST eae20001','Test',100,150,q,1,array[]::text[]);
  if not (replay->>'replayed')::boolean or replay->>'id' <> r->>'id' then raise exception 'retry not idempotent'; end if;
  denied:=false; begin perform public.atlas_capture_register('eae20000-0000-4000-8000-000000000001','Changed','Test',100,150,q,1,array[]::text[]); exception when invalid_parameter_value then denied:=true; end; if not denied then raise exception 'changed retry accepted'; end if;
  denied:=false; begin perform public.atlas_capture_register('eae20000-0000-4000-8000-000000000002','ATLAS ROLLBACK TEST eae20001','Test',100,150,q,1,array[]::text[]); exception when unique_violation then denied:=true; end; if not denied then raise exception 'duplicate accepted'; end if;
  denied:=false; begin perform public.atlas_capture_register('eae20000-0000-4000-8000-000000000003','ATLAS ROLLBACK TEST stale','Test',100,150,q+1,1,array[]::text[]); exception when invalid_parameter_value then denied:=true; end; if not denied then raise exception 'stale price accepted'; end if;
  denied:=false; begin perform public.atlas_capture_register('eae20000-0000-4000-8000-000000000004','ATLAS ROLLBACK TEST photo','Test',100,150,q,1,array['atlas/eae10000-0000-4000-8000-000000000001/eae20000-0000-4000-8000-000000000004/1.jpg']); exception when invalid_parameter_value then denied:=true; end; if not denied then raise exception 'missing photo accepted'; end if;
  denied:=false; begin perform public.atlas_capture_register('eae20000-0000-4000-8000-000000000005','ATLAS ROLLBACK TEST markup','Test',100,149,q,1,array[]::text[]); exception when invalid_parameter_value then denied:=true; end; if not denied then raise exception 'low markup accepted'; end if;
  denied:=false; begin insert into public.products(code,name) values('ATLAS-FORBIDDEN','ATLAS-FORBIDDEN'); exception when insufficient_privilege then denied:=true; end; if not denied then raise exception 'direct insert permitted'; end if;
  begin update public.products set name='ATLAS-FORBIDDEN' where id=(r->>'id')::bigint; get diagnostics n=row_count; if n<>0 then raise exception 'update permitted'; end if; exception when insufficient_privilege then null; end;
  begin delete from public.products where id=(r->>'id')::bigint; get diagnostics n=row_count; if n<>0 then raise exception 'delete permitted'; end if; exception when insufficient_privilege then null; end;
  begin select count(*) into n from public.sales; if n<>0 then raise exception 'sales visible'; end if; exception when insufficient_privilege then null; end;
  denied:=false; begin perform public.donatello_checkout_status('eae20000-0000-4000-8000-000000000001'); exception when others then denied:=true; end; if not denied then raise exception 'financial RPC accessible'; end if;
  denied:=false; begin perform count(*) from atlas_capture_private.receipts; exception when insufficient_privilege then denied:=true; end; if not denied then raise exception 'audit readable'; end if;
end $test$;
reset role;
update atlas_capture_private.members set active=false where user_id='eae10000-0000-4000-8000-000000000001';
set local role authenticated;
do $test$ begin
  begin perform public.atlas_capture_quote(150); raise exception 'disabled account allowed'; exception when insufficient_privilege then null; end;
end $test$;
reset role;
set local role anon;
do $test$ begin
  begin perform public.atlas_capture_quote(150); raise exception 'anon allowed'; exception when insufficient_privilege then null; end;
end $test$;
reset role;

rollback;
