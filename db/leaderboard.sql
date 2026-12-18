-- The global leaderboards (single player: the 60-second game, and Cache Invalidation), on Supabase. Paste all of this into SQL Editor and press Run. Safe to run again: it keeps the scores.
--
-- The key inside the game is public, so nobody gets at the table itself: everything goes through the three functions below.
-- A player is a random id made on their phone. It is never shown to others, so nobody can change somebody else's line.
-- The size is sent by the phone, so a determined person can make one up: do not hand out valuable prizes by this list.

create table if not exists public.scores (
  player uuid primary key,
  name text not null check (char_length(name) between 1 and 16),
  m numeric(4, 1) not null check (m > 0 and m <= 60),
  eaten int not null default 0 check (eaten between 0 and 20000),
  at timestamptz not null default now(),       -- when this size was reached: first come, first placed
  made timestamptz not null default now()
);
create index if not exists scores_order on public.scores (m desc, at);
alter table public.scores enable row level security;
revoke all on public.scores from public, anon, authenticated;

-- Cache Invalidation (the endless mode): how long each player lasted, in seconds. Same player ids and names as above.
create table if not exists public.endless (
  player uuid primary key,
  name text not null check (char_length(name) between 1 and 16),
  s int not null check (s between 1 and 36000),
  wave int not null default 1 check (wave between 1 and 2000),
  eaten int not null default 0 check (eaten between 0 and 200000),
  at timestamptz not null default now(),
  made timestamptz not null default now()
);
create index if not exists endless_order on public.endless (s desc, at);
alter table public.endless enable row level security;
revoke all on public.endless from public, anon, authenticated;

-- the same rules as server/names.js
create or replace function public.clean_name(p text) returns text language plpgsql volatile set search_path = '' as $$
declare
  n text := btrim(left(btrim(regexp_replace(regexp_replace(normalize(coalesce(p, ''), NFC), '[[:cntrl:]<>&"''`\\​-‏‪-‮⁠-⁩﻿]', '', 'g'), '\s+', ' ', 'g')), 16));
  low text := regexp_replace(lower(n), '[\s._-]', '', 'g');
  flat text := translate(regexp_replace(normalize(replace(lower(n), 'đ', 'd'), NFD), '[̀-ͯ]', '', 'g'), '01!|34@5$', 'oiiieaass');
  solid text := regexp_replace(flat, '[^a-z]', '', 'g');
begin
  if n = '' or low ~ '(lồn|lozn|cặc|buồi|đéo|địt)' or solid ~ '(cave|fuck|shit|bitch|dick|cunt|nigger|nigga|porn)'
    or flat ~ '\m(djt|dmm|dcm|vcl|vkl|sex|cak|rape)\M' or (flat !~ '[a-z]{2}' and solid ~ '(djt|dmm|dcm|vcl|vkl|sex|cak)')
  then return 'Cache ' || (100 + floor(random() * 900))::int; end if;
  return n;
end $$;

-- the first 50, and where this player stands
create or replace function public.leaderboard(p_player uuid default null) returns json language sql stable security definer set search_path = '' as $$
  with r as (select player, name, m, eaten, row_number() over (order by m desc, at, player) as rank from public.scores),
       me as (select * from r where player = p_player)
  select json_build_object(
    'total', (select count(*) from r),
    'top', coalesce((select json_agg(json_build_object('rank', rank, 'name', name, 'm', m, 'eaten', eaten, 'me', player is not distinct from p_player) order by rank) from r where rank <= 50), '[]'::json),
    'me', (select json_build_object('rank', rank, 'name', name, 'm', m, 'eaten', eaten) from me),
    'above', (select json_build_object('name', r.name, 'm', r.m) from r, me where r.rank = me.rank - 1));
$$;

-- is this name somebody else's, on either list? (capitals and spaces do not make it another name)
create or replace function public.name_taken(n text, p_player uuid) returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.scores where player <> p_player and lower(replace(name, ' ', '')) = lower(replace(n, ' ', '')))
      or exists (select 1 from public.endless where player <> p_player and lower(replace(name, ' ', '')) = lower(replace(n, ' ', '')));
$$;

-- one line per player: the best size stays, the name can change, but not to one somebody else has (capitals and spaces do not make it another name).
-- A line keeps the name it already has, so two that were the same before this rule go on working.
create or replace function public.submit_score(p_player uuid, p_name text, p_m numeric, p_eaten int default 0) returns json language plpgsql volatile security definer set search_path = '' as $$
declare n text := public.clean_name(p_name); was text;
begin
  if p_player is null or p_m is null or not (p_m > 0 and p_m <= 60) then raise exception 'bad score'; end if;
  if not exists (select 1 from public.scores where player = p_player) and (select count(*) from public.scores where made > now() - interval '1 minute') >= 120 then raise exception 'too many new players'; end if;
  select name into was from public.scores where player = p_player;
  if was is distinct from n then
    perform pg_advisory_xact_lock(20261227);   -- one at a time, or two people could take a name in the same moment
    for k in 1..20 loop
      exit when not public.name_taken(n, p_player);
      if k = 20 then raise exception 'name taken'; end if;
      n := public.clean_name(p_name);   -- (a made-up "Cache 123" comes out different each time)
    end loop;
    update public.endless set name = n where player = p_player;   -- one name on both lists
  end if;
  insert into public.scores as s (player, name, m, eaten) values (p_player, n, round(p_m, 1), least(greatest(coalesce(p_eaten, 0), 0), 20000))
  on conflict (player) do update set name = excluded.name, m = greatest(s.m, excluded.m),
    eaten = case when excluded.m > s.m then excluded.eaten else s.eaten end, at = case when excluded.m > s.m then now() else s.at end;
  return public.leaderboard(p_player);
end $$;

-- Cache Invalidation: the same, by seconds lasted
create or replace function public.endless_board(p_player uuid default null) returns json language sql stable security definer set search_path = '' as $$
  with r as (select player, name, s, wave, row_number() over (order by s desc, at, player) as rank from public.endless),
       me as (select * from r where player = p_player)
  select json_build_object(
    'total', (select count(*) from r),
    'top', coalesce((select json_agg(json_build_object('rank', rank, 'name', name, 's', s, 'wave', wave, 'me', player is not distinct from p_player) order by rank) from r where rank <= 50), '[]'::json),
    'me', (select json_build_object('rank', rank, 'name', name, 's', s, 'wave', wave) from me),
    'above', (select json_build_object('name', r.name, 's', r.s) from r, me where r.rank = me.rank - 1));
$$;

create or replace function public.submit_endless(p_player uuid, p_name text, p_s int, p_wave int default 1, p_eaten int default 0) returns json language plpgsql volatile security definer set search_path = '' as $$
declare n text := public.clean_name(p_name); was text;
begin
  if p_player is null or p_s is null or not (p_s between 1 and 36000) then raise exception 'bad score'; end if;
  if not exists (select 1 from public.endless where player = p_player) and (select count(*) from public.endless where made > now() - interval '1 minute') >= 120 then raise exception 'too many new players'; end if;
  select name into was from public.endless where player = p_player;
  if was is null then select name into was from public.scores where player = p_player; end if;
  if was is distinct from n then
    perform pg_advisory_xact_lock(20261227);
    for k in 1..20 loop
      exit when not public.name_taken(n, p_player);
      if k = 20 then raise exception 'name taken'; end if;
      n := public.clean_name(p_name);
    end loop;
    update public.scores set name = n where player = p_player;
  end if;
  insert into public.endless as e (player, name, s, wave, eaten) values (p_player, n, p_s, least(greatest(coalesce(p_wave, 1), 1), 2000), least(greatest(coalesce(p_eaten, 0), 0), 200000))
  on conflict (player) do update set name = excluded.name, s = greatest(e.s, excluded.s),
    wave = case when excluded.s > e.s then excluded.wave else e.wave end, eaten = case when excluded.s > e.s then excluded.eaten else e.eaten end, at = case when excluded.s > e.s then now() else e.at end;
  return public.endless_board(p_player);
end $$;

-- off both lists
create or replace function public.remove_score(p_player uuid) returns void language sql volatile security definer set search_path = '' as $$ delete from public.scores where player = p_player; delete from public.endless where player = p_player $$;

revoke execute on function public.clean_name(text), public.name_taken(text, uuid), public.leaderboard(uuid), public.submit_score(uuid, text, numeric, int), public.remove_score(uuid), public.endless_board(uuid), public.submit_endless(uuid, text, int, int, int) from public, anon, authenticated;
grant execute on function public.leaderboard(uuid), public.submit_score(uuid, text, numeric, int), public.remove_score(uuid), public.endless_board(uuid), public.submit_endless(uuid, text, int, int, int) to anon;
notify pgrst, 'reload schema';
