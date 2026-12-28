-- Atlas: separate allowlist, no membership in pos_authorized_users.
-- Apply only after review and transaction tests; no account is enabled by this migration.
create schema atlas_capture_private;
revoke all on schema atlas_capture_private from public, anon, authenticated;
grant usage on schema atlas_capture_private to authenticated;
create table atlas_capture_private.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  active boolean not null default false,
  created_at timestamptz not null default now()
);
create table atlas_capture_private.receipts (
  request_id uuid primary key,
  actor uuid not null,
  payload jsonb not null,
  product_id bigint not null,
  code text not null,
  public_price numeric not null,
  created_at timestamptz not null default now()
);
alter table atlas_capture_private.members enable row level security;
alter table atlas_capture_private.receipts enable row level security;
revoke all on all tables in schema atlas_capture_private from public, anon, authenticated;
create function atlas_capture_private.allowed() returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null
    and exists (select 1 from atlas_capture_private.members m where m.user_id=auth.uid() and m.active)
    and not exists (select 1 from public.pos_authorized_users p where p.user_id=auth.uid() and p.active);
$$;
revoke all on function atlas_capture_private.allowed() from public, anon, authenticated;
grant execute on function atlas_capture_private.allowed() to authenticated;

create function atlas_capture_private.quote(p_target_net numeric) returns numeric
language plpgsql stable security definer set search_path = ''
as $$
declare s record; factor numeric; proportion numeric; fixed_amount numeric; minimum numeric; candidate numeric; step_size numeric; fee numeric;
begin
  if not atlas_capture_private.allowed() then raise exception 'Atlas capture not authorized' using errcode='42501'; end if;
  if p_target_net is null or not (p_target_net between 0.01 and 1000000) or round(p_target_net,2) <> p_target_net then
    raise exception 'Invalid target price' using errcode='22023';
  end if;
  select enabled, rate_percent, fixed_fee_mxn, vat_percent into s from public.pos_payment_fee_settings where id=1;
  if not found or s.enabled is null or s.rate_percent is null or s.fixed_fee_mxn is null or s.vat_percent is null or not (s.rate_percent between 0 and 20 and s.fixed_fee_mxn between 0 and 1000 and s.vat_percent between 0 and 30) then
    raise exception 'Card fee configuration unavailable' using errcode='22023';
  end if;
  if not s.enabled then return p_target_net; end if;
  factor := 1+s.vat_percent/100;
  proportion := s.rate_percent/100*factor;
  fixed_amount := s.fixed_fee_mxn*factor;
  minimum := ceil((p_target_net+fixed_amount)/(1-proportion)*100)/100;
  for i in 1..3 loop
    if minimum-round((minimum*s.rate_percent/100+s.fixed_fee_mxn)*factor,2) >= p_target_net then exit; end if;
    minimum := minimum+0.01;
  end loop;
  for i in 1..3 loop
    candidate := minimum-0.01;
    if candidate < 0.01 or candidate-round((candidate*s.rate_percent/100+s.fixed_fee_mxn)*factor,2)<p_target_net then exit; end if;
    minimum := candidate;
  end loop;
  step_size := case when minimum < 1000 then 10 when minimum < 3000 then 50 else 100 end;
  candidate := ceil(minimum/step_size)*step_size;
  for i in 1..5 loop
    fee := round((candidate*s.rate_percent/100+s.fixed_fee_mxn)*factor,2);
    if candidate-fee >= p_target_net then return candidate; end if;
    candidate := candidate+step_size;
  end loop;
  raise exception 'Unable to calculate card fee';
end; $$;
revoke all on function atlas_capture_private.quote(numeric) from public, anon, authenticated;
grant execute on function atlas_capture_private.quote(numeric) to authenticated;
create function public.atlas_capture_quote(p_target_net numeric) returns numeric
language sql stable security invoker set search_path = ''
as $$ select atlas_capture_private.quote(p_target_net); $$;
revoke all on function public.atlas_capture_quote(numeric) from public, anon, authenticated;
grant execute on function public.atlas_capture_quote(numeric) to authenticated;

-- Upload only new media into a separate, size-limited bucket; existing POS media policies are unchanged.
create function public.atlas_capture_can_upload(p_path text) returns boolean
language sql stable security invoker set search_path = ''
as $$
 select atlas_capture_private.allowed() and coalesce(p_path ~
 ('^atlas/'||auth.uid()::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[1-4][.](jpg|jpeg|png|webp)$'),false);
$$;
revoke all on function public.atlas_capture_can_upload(text) from public, anon, authenticated;
grant execute on function public.atlas_capture_can_upload(text) to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('atlas-product-images','atlas-product-images',true,5242880,array['image/jpeg','image/png','image/webp']);
create policy atlas_capture_new_photo on storage.objects for insert to authenticated
with check (bucket_id='atlas-product-images' and public.atlas_capture_can_upload(name));

create function atlas_capture_private.register(
 p_request_id uuid, p_name text, p_category text, p_cost_mxn numeric, p_target_net numeric,
 p_approved_public_price numeric, p_stock integer, p_images text[]
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid(); v_name text := btrim(p_name); v_category text := btrim(p_category);
  v_price numeric; v_payload jsonb; v_receipt atlas_capture_private.receipts%rowtype;
  v_code text; v_id bigint; v_path text; v_url text;
  v_images text[] := array[]::text[]; v_index integer:=0;
begin
  if not atlas_capture_private.allowed() then raise exception 'Atlas capture not authorized' using errcode='42501'; end if;
  if p_request_id is null or v_name is null or length(v_name) not between 1 and 180 or v_category is null or length(v_category) not between 1 and 100
     or p_cost_mxn is null or not (p_cost_mxn between 0.01 and 1000000) or round(p_cost_mxn,2)<>p_cost_mxn
     or p_target_net is null or not (p_target_net between 0.01 and 1000000) or round(p_target_net,2)<>p_target_net
     or p_target_net < p_cost_mxn*1.5
     or p_approved_public_price is null or not (p_approved_public_price between 0.01 and 2000000) or round(p_approved_public_price,2)<>p_approved_public_price
     or p_stock is null or p_stock not between 1 and 1000
     or p_images is null or cardinality(p_images)>4 or coalesce(array_ndims(p_images),1)<>1
  then raise exception 'Invalid capture fields or target below 50 percent markup' using errcode='22023'; end if;
  v_payload := jsonb_build_object('name',v_name,'category',v_category,'cost',p_cost_mxn,'target',p_target_net,'approved',p_approved_public_price,'stock',p_stock,'images',p_images);
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,0));
  select * into v_receipt from atlas_capture_private.receipts where request_id=p_request_id;
  if found then
    if v_receipt.actor<>v_actor or v_receipt.payload<>v_payload then raise exception 'Request already used' using errcode='22023'; end if;
    return jsonb_build_object('id',v_receipt.product_id,'code',v_receipt.code,'price',v_receipt.public_price,'replayed',true);
  end if;
  v_price := atlas_capture_private.quote(p_target_net);
  if v_price<>p_approved_public_price then raise exception 'Price changed: request a fresh quote and approval' using errcode='22023'; end if;
  foreach v_path in array p_images loop
    v_index:=v_index+1;
    if v_path is null or not public.atlas_capture_can_upload(v_path)
       or v_path !~ ('^atlas/'||v_actor::text||'/'||p_request_id::text||'/'||v_index::text||'[.](jpg|jpeg|png|webp)$')
       or not exists(select 1 from storage.objects o where o.bucket_id='atlas-product-images' and o.name=v_path)
    then raise exception 'Missing or invalid uploaded photo' using errcode='22023'; end if;
    v_url := 'https://lotgmhfqzthhhadavwlu.supabase.co/storage/v1/object/public/atlas-product-images/'||v_path;
    v_images:=array_append(v_images,v_url);
  end loop;
  -- Brief serialization with other product writers; no existing product is changed.
  lock table public.products in share row exclusive mode;
  if exists(select 1 from public.products p where lower(regexp_replace(btrim(p.name),'[[:space:]]+',' ','g'))=lower(regexp_replace(v_name,'[[:space:]]+',' ','g'))
       and lower(btrim(coalesce(p.category,'General')))=lower(v_category)) then
    raise exception 'Possible duplicate product; review in POS' using errcode='23505';
  end if;
  v_code := 'DON-A-'||upper(substr(replace(p_request_id::text,'-',''),1,16));
  insert into public.products(code,name,category,cost,price,stock,image_url,image_url_2,image_url_3,image_url_4)
  values(v_code,v_name,v_category,p_cost_mxn,v_price,p_stock,v_images[1],v_images[2],v_images[3],v_images[4]) returning id into v_id;
  insert into atlas_capture_private.receipts(request_id,actor,payload,product_id,code,public_price)
  values(p_request_id,v_actor,v_payload,v_id,v_code,v_price);
  return jsonb_build_object('id',v_id,'code',v_code,'price',v_price,'replayed',false);
end; $$;
revoke all on function atlas_capture_private.register(uuid,text,text,numeric,numeric,numeric,integer,text[]) from public, anon, authenticated;
grant execute on function atlas_capture_private.register(uuid,text,text,numeric,numeric,numeric,integer,text[]) to authenticated;
create function public.atlas_capture_register(
 p_request_id uuid, p_name text, p_category text, p_cost_mxn numeric, p_target_net numeric,
 p_approved_public_price numeric, p_stock integer, p_images text[]
) returns jsonb
language sql security invoker set search_path = ''
as $$ select atlas_capture_private.register(p_request_id,p_name,p_category,p_cost_mxn,p_target_net,p_approved_public_price,p_stock,p_images); $$;
revoke all on function public.atlas_capture_register(uuid,text,text,numeric,numeric,numeric,integer,text[]) from public, anon, authenticated;
grant execute on function public.atlas_capture_register(uuid,text,text,numeric,numeric,numeric,integer,text[]) to authenticated;
