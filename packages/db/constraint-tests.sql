-- Self-checking constraint tests (15 cases). Run on an EMPTY database after migrating:
--   psql -v ON_ERROR_STOP=1 -f constraint-tests.sql
-- Any failed expectation raises an exception and psql exits non-zero.
-- `pnpm db:constraint-tests` runs it on a scratch database.
\set ON_ERROR_STOP 1

create or replace function pg_temp.expect_violation(stmt text, constraint_name text) returns void
language plpgsql as $$
declare c text;
begin
  begin
    execute stmt;
  exception when others then
    get stacked diagnostics c = constraint_name;
    if c is distinct from expect_violation.constraint_name then
      raise exception 'FAIL: expected %, got % (%)', expect_violation.constraint_name, c, sqlerrm;
    end if;
    raise notice 'PASS: % rejected by %', left(stmt, 60), c;
    return;
  end;
  raise exception 'FAIL: statement succeeded, expected %: %', expect_violation.constraint_name, stmt;
end $$;

-- fixtures
insert into "user"(id,name,email) values ('u1','A','a@x.lt'),('u2','B','b@x.lt');
-- customer_profiles and limit_accounts rows come from the user_bootstrap trigger (T14)

-- T1 a Stripe deposit must carry the exchange rate it was priced at (C3)
select pg_temp.expect_violation($q$insert into deposits(user_id,grants_limit_usd_cents,deposit_usd_cents,amount_eur_cents) values ('u1',1000000,100000,96900)$q$, 'deposits_rate_chk');
-- T2 a manual payment is recorded in EUR without a rate
insert into deposits(user_id,grants_limit_usd_cents,deposit_usd_cents,amount_eur_cents,status,payment_method,idempotency_key) values ('u1',1000000,100000,96900,'succeeded','manual','adm-pay-1');
-- T3 a manual payment recorded twice (double click)
select pg_temp.expect_violation($q$insert into deposits(user_id,grants_limit_usd_cents,deposit_usd_cents,amount_eur_cents,status,payment_method,idempotency_key) values ('u1',1000000,100000,96900,'succeeded','manual','adm-pay-1')$q$, 'deposits_idempotency_key_unique');
-- T4 a deposit with no amount
select pg_temp.expect_violation($q$insert into deposits(user_id,grants_limit_usd_cents,deposit_usd_cents,amount_eur_cents,ecb_rate,fx_margin_percent,applied_rate) values ('u1',1000000,100000,0,0.95,2,0.969)$q$, 'deposits_amount_chk');
-- T5 one active rate card
insert into rate_cards(name,status) values ('v1','active');
select pg_temp.expect_violation($q$insert into rate_cards(name,status) values ('v2','active')$q$, 'rate_cards_one_active_uq');

-- T6 Stripe refund recorded twice (admin path + webhook)
insert into deposit_transactions(deposit_id,kind,origin,amount_eur_cents,stripe_object_id) values ((select id from deposits where idempotency_key='adm-pay-1'),'refund','platform',50000,'re_123');
select pg_temp.expect_violation($q$insert into deposit_transactions(deposit_id,kind,origin,amount_eur_cents,stripe_object_id) values ((select id from deposits where idempotency_key='adm-pay-1'),'refund','stripe_dashboard',50000,'re_123')$q$, 'deposit_tx_stripe_kind_uq');
-- T7 admin forfeit double-click
insert into deposit_transactions(deposit_id,kind,origin,amount_eur_cents,idempotency_key) values ((select id from deposits where idempotency_key='adm-pay-1'),'forfeit','platform',10000,'adm-1');
select pg_temp.expect_violation($q$insert into deposit_transactions(deposit_id,kind,origin,amount_eur_cents,idempotency_key) values ((select id from deposits where idempotency_key='adm-pay-1'),'forfeit','platform',10000,'adm-1')$q$, 'deposit_transactions_idempotency_key_unique');
-- T8 admin row without any dedupe key
select pg_temp.expect_violation($q$insert into deposit_transactions(deposit_id,kind,origin,amount_eur_cents) values ((select id from deposits where idempotency_key='adm-pay-1'),'forfeit','platform',10000)$q$, 'deposit_tx_dedupe_chk');
-- T9 negative bidding limit
select pg_temp.expect_violation($q$update limit_accounts set granted_usd_cents=-1 where user_id='u1'$q$, 'limit_accounts_nonneg_chk');
-- T10 invalid role (Better Auth default 'user' must be configured away)
select pg_temp.expect_violation($q$update "user" set role='user' where id='u1'$q$, 'user_role_chk');
-- T11 towing rate with neither yard nor state
insert into ports(code,name,country,kind) values ('US-NJ','Newark','US','us_export');
select pg_temp.expect_violation($q$insert into towing_rates(rate_card_id,port_id,price_usd_cents) values (1,1,50000)$q$, 'towing_target_chk');
-- T12 a dealer override of 0% deposit
select pg_temp.expect_violation($q$update customer_profiles set deposit_percent_override=0 where user_id='u1'$q$, 'customer_overrides_chk');

-- T13 vehicles without VIN are allowed (many)
insert into vehicles(make) values ('X'),('Y');

-- T14 every new user gets a customer profile and a zero bidding limit (§4.2)
do $$
begin
  if (select count(*) from customer_profiles where user_id in ('u1','u2')) <> 2 then
    raise exception 'FAIL: T14 customer_profiles not bootstrapped';
  end if;
  if (select count(*) from limit_accounts where user_id = 'u2' and granted_usd_cents = 0) <> 1 then
    raise exception 'FAIL: T14 limit_accounts not bootstrapped';
  end if;
  raise notice 'PASS: T14 user insert bootstraps profile and limit account';
end $$;

-- T15 a preset plan needs a positive limit; the defaults come from the default_plans migration
select pg_temp.expect_violation($q$insert into plans(code,name,limit_usd_cents) values ('zero','Zero',0)$q$, 'plans_amounts_chk');
do $$
begin
  if (select count(*) from plans where code in ('starter','standard','pro')) <> 3 then
    raise exception 'FAIL: T15 default presets missing';
  end if;
  raise notice 'PASS: T15 default presets present';
end $$;

\echo 'ALL CONSTRAINT TESTS PASSED'
