-- Crawlmates persistent coin wallet and paid skin listings. Run after supabase-setup.sql.
alter table public.accounts add column if not exists coin_balance bigint not null default 0;
alter table public.accounts drop constraint if exists accounts_coin_balance_check;
alter table public.accounts add constraint accounts_coin_balance_check check (coin_balance >= 0);
alter table public.skins add column if not exists coin_price integer not null default 0;
alter table public.skins drop constraint if exists skins_coin_price_check;
alter table public.skins add constraint skins_coin_price_check check (coin_price between 0 and 100000);
grant select (coin_price) on public.skins to anon, authenticated;

create table if not exists public.skin_purchases (
 skin_id uuid not null references public.skins(id) on delete restrict,
 buyer_id uuid not null references public.accounts(id) on delete restrict,
 seller_id uuid not null references public.accounts(id) on delete restrict,
 price integer not null check (price > 0),
 created_at timestamptz not null default now(),
 primary key (skin_id, buyer_id), check (buyer_id <> seller_id)
);
create table if not exists public.coin_ledger (
 id bigint generated always as identity primary key,
 account_id uuid not null references public.accounts(id) on delete restrict,
 amount bigint not null check (amount <> 0),
 reason text not null, reference_id text not null,
 created_at timestamptz not null default now(),
 unique (account_id, reason, reference_id)
);
create index if not exists coin_ledger_account_idx on public.coin_ledger(account_id, created_at desc);
create table if not exists public.stripe_coin_events (
 event_id text primary key, checkout_session_id text not null unique,
 account_id uuid not null references public.accounts(id) on delete restrict,
 coins integer not null check (coins > 0),
 amount_total integer not null check (amount_total > 0),
 created_at timestamptz not null default now()
);
alter table public.skin_purchases enable row level security;
alter table public.coin_ledger enable row level security;
alter table public.stripe_coin_events enable row level security;
revoke all on public.skin_purchases, public.coin_ledger, public.stripe_coin_events from anon, authenticated, public;

create or replace function public.shop_account(p_token text)
returns json language plpgsql security definer set search_path = public as $$
declare v_acc accounts := acct_from_token(p_token);
begin
 if v_acc.id is null then raise exception 'SIGN_IN'; end if;
 return json_build_object('account_id',v_acc.id,'name',v_acc.name,'coin_balance',v_acc.coin_balance);
end $$;

create or replace function public.skin_access(p_skin uuid,p_token text)
returns json language plpgsql security definer set search_path = public as $$
declare v_acc accounts := acct_from_token(p_token); v_skin skins; v_owned boolean := false;
begin
 select * into v_skin from skins where id=p_skin and not hidden;
 if v_skin.id is null then raise exception 'NOT_FOUND'; end if;
 if v_acc.id is not null then
  v_owned := v_skin.account_id=v_acc.id or exists(select 1 from skin_purchases where skin_id=p_skin and buyer_id=v_acc.id);
 end if;
 return json_build_object('owned',v_owned,'coin_price',v_skin.coin_price,'coin_balance',coalesce(v_acc.coin_balance,0));
end $$;

create or replace function public.set_skin_price(p_skin uuid,p_price integer,p_token text)
returns integer language plpgsql security definer set search_path = public as $$
declare v_acc accounts := acct_from_token(p_token); v_skin skins;
begin
 if v_acc.id is null then raise exception 'SIGN_IN'; end if;
 if p_price is null or p_price<0 or p_price>100000 then raise exception 'BAD_PRICE'; end if;
 select * into v_skin from skins where id=p_skin for update;
 if v_skin.id is null then raise exception 'NOT_FOUND'; end if;
 if v_skin.account_id is distinct from v_acc.id then raise exception 'NOT_OWNER'; end if;
 if v_skin.hidden or v_skin.review in ('pending','rejected') then raise exception 'SKIN_UNAVAILABLE'; end if;
 update skins set coin_price=p_price where id=p_skin;
 return p_price;
end $$;

create or replace function public.purchase_skin(p_skin uuid,p_token text)
returns json language plpgsql security definer set search_path = public as $$
declare v_buyer accounts; v_seller accounts; v_skin skins; v_price integer; v_ref text;
begin
 v_buyer := acct_from_token(p_token);
 if v_buyer.id is null then raise exception 'SIGN_IN'; end if;
 select * into v_skin from skins where id=p_skin and not hidden for update;
 if v_skin.id is null then raise exception 'NOT_FOUND'; end if;
 if v_skin.coin_price<=0 then raise exception 'FREE_SKIN'; end if;
 if v_skin.account_id is null then raise exception 'SELLER_UNAVAILABLE'; end if;
 if v_skin.account_id=v_buyer.id then raise exception 'OWN_SKIN'; end if;
 if exists(select 1 from skin_purchases where skin_id=p_skin and buyer_id=v_buyer.id) then
  return json_build_object('owned',true,'already_owned',true,'coin_balance',v_buyer.coin_balance);
 end if;
 v_price:=v_skin.coin_price;
 v_ref:='skin:'||p_skin::text||':buyer:'||v_buyer.id::text;
 perform id from accounts where id in (v_buyer.id,v_skin.account_id) order by id for update;
 select * into v_buyer from accounts where id=v_buyer.id;
 select * into v_seller from accounts where id=v_skin.account_id;
 if v_seller.id is null then raise exception 'SELLER_UNAVAILABLE'; end if;
 if v_buyer.coin_balance<v_price then raise exception 'NOT_ENOUGH_COINS'; end if;
 insert into skin_purchases(skin_id,buyer_id,seller_id,price) values(p_skin,v_buyer.id,v_seller.id,v_price);
 update accounts set coin_balance=coin_balance-v_price where id=v_buyer.id;
 update accounts set coin_balance=coin_balance+v_price where id=v_seller.id;
 insert into coin_ledger(account_id,amount,reason,reference_id)
 values(v_buyer.id,-v_price,'skin_purchase',v_ref),(v_seller.id,v_price,'skin_sale',v_ref);
 return json_build_object('owned',true,'already_owned',false,'coin_balance',v_buyer.coin_balance-v_price,'price_paid',v_price);
end $$;

create or replace function public.grant_coin_pack(p_event_id text,p_checkout_session_id text,p_account_id uuid,p_coins integer,p_amount_total integer)
returns json language plpgsql security definer set search_path = public as $$
declare v_rows integer;
begin
 if p_event_id is null or p_event_id !~ '^evt_[A-Za-z0-9]+$'
 or p_checkout_session_id is null or p_checkout_session_id !~ '^cs_[A-Za-z0-9_]+$'
 or p_coins is null or p_coins<1 or p_coins>1000000
 or p_amount_total is null or p_amount_total<1 then raise exception 'BAD_STRIPE_FULFILLMENT'; end if;
 perform 1 from accounts where id=p_account_id for update;
 if not found then raise exception 'ACCOUNT_NOT_FOUND'; end if;
 insert into stripe_coin_events(event_id,checkout_session_id,account_id,coins,amount_total)
 values(p_event_id,p_checkout_session_id,p_account_id,p_coins,p_amount_total) on conflict do nothing;
 get diagnostics v_rows=row_count;
 if v_rows=0 then return json_build_object('credited',false,'duplicate',true); end if;
 update accounts set coin_balance=coin_balance+p_coins where id=p_account_id;
 insert into coin_ledger(account_id,amount,reason,reference_id)
 values(p_account_id,p_coins,'stripe_coin_pack',p_checkout_session_id);
 return json_build_object('credited',true,'coins',p_coins);
end $$;

revoke all on function public.shop_account(text) from public;
revoke all on function public.skin_access(uuid,text) from public;
revoke all on function public.set_skin_price(uuid,integer,text) from public;
revoke all on function public.purchase_skin(uuid,text) from public;
grant execute on function public.shop_account(text) to anon,authenticated;
grant execute on function public.skin_access(uuid,text) to anon,authenticated;
grant execute on function public.set_skin_price(uuid,integer,text) to anon,authenticated;
grant execute on function public.purchase_skin(uuid,text) to anon,authenticated;
revoke all on function public.grant_coin_pack(text,text,uuid,integer,integer) from public,anon,authenticated;
grant execute on function public.grant_coin_pack(text,text,uuid,integer,integer) to service_role;
