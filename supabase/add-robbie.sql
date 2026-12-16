/* Robbie joins the trip (2026-12-16). Paste once into the Supabase SQL editor and run. It only widens the name checks:
   every check constraint in schema public whose definition names 'Saulie' is dropped and re-added under the same name
   with 'Robbie' beside her. No row is inserted, updated or deleted. Running it again skips constraints that already
   name 'Robbie', so a second run changes nothing. One transaction: any failure leaves every constraint as it was. */
begin;

do $$
declare
  c record;
  def text;
  n int := 0;
begin
  for c in
    select con.conname, rel.relname, pg_get_constraintdef(con.oid) as condef
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace ns on ns.oid = rel.relnamespace
    where ns.nspname = 'public' and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%''Saulie''%'
      and pg_get_constraintdef(con.oid) not like '%''Robbie''%'
  loop
    -- 'Saulie' or 'Saulie'::text becomes 'Saulie', 'Robbie' with the same cast, in both the IN (...) and = ANY (ARRAY[...]) forms.
    def := regexp_replace(c.condef, '''Saulie''((::[a-z ]+)?)', '''Saulie''\1, ''Robbie''\1', 'g');
    execute format('alter table public.%I drop constraint %I', c.relname, c.conname);
    execute format('alter table public.%I add constraint %I %s', c.relname, c.conname, def);
    raise notice 'widened %.%: %', c.relname, c.conname, def;
    n := n + 1;
  end loop;
  raise notice '% constraint(s) widened for Robbie', n;
end
$$;

commit;
