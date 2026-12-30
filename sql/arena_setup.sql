-- =========================================================================
-- BLOOMI ARENA – Supabase Database & Anti-Cheat RPC Setup
-- Chạy MỘT LẦN trong Supabase Dashboard -> SQL Editor.
-- An toàn khi chạy lại nhiều lần (idempotent).
-- Bảo mật: đáp án đúng và giải thích chỉ tồn tại trong bảng nội bộ có RLS chặn đọc trực tiếp.
-- =========================================================================

-- 1) BẢNG NGÂN HÀNG CÂU HỎI (CHỈ SERVER / SECURITY DEFINER ĐỌC ĐƯỢC)
create table if not exists public.arena_questions (
  id text primary key,
  subject text not null check (subject in ('math','physics','chemistry','biology','english','literature','history','geography','informatics')),
  difficulty text not null check (difficulty in ('beginner','intermediate','advanced','expert')),
  q_type text not null check (q_type in ('mcq','tf')),
  prompt text not null,
  options text[] not null,
  correct_index int not null check (correct_index >= 0 and correct_index <= 3),
  explanation text not null,
  source_ref text not null
);
alter table public.arena_questions enable row level security;
revoke all on public.arena_questions from anon, authenticated;

-- 2) BẢNG TRẬN ĐẤU (KHÔNG CHO CLIENT GHI TRỰC TIẾP; KHÔNG LƯU ĐÁP ÁN HAY KẾ HOẠCH AI)
create table if not exists public.arena_matches (
  id uuid primary key default gen_random_uuid(),
  room_code text unique,
  mode text not null check (mode in ('pvp','ai','quick')),
  subject text not null,
  difficulty text not null check (difficulty in ('beginner','intermediate','advanced','expert')),
  q_count int not null check (q_count between 10 and 15),
  q_duration int not null check (q_duration between 10 and 60),
  status text not null default 'waiting' check (status in ('waiting','active','finished','cancelled')),
  host_id uuid not null,
  guest_id uuid,
  host_name text not null,
  guest_name text,
  host_ready boolean not null default false,
  guest_ready boolean not null default false,
  host_score int not null default 0,
  guest_score int not null default 0,
  host_correct int not null default 0,
  guest_correct int not null default 0,
  host_answered int not null default 0,
  guest_answered int not null default 0,
  host_wrong_streak int not null default 0,
  guest_wrong_streak int not null default 0,
  host_seen_at timestamptz not null default now(),
  guest_seen_at timestamptz,
  ai_name text,
  ai_difficulty text,
  ai_score int not null default 0,
  ai_correct int not null default 0,
  ai_answered int not null default 0,
  question_ids text[] not null,
  winner_side text check (winner_side in ('host','guest','ai','draw')),
  end_reason text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.arena_matches enable row level security;
drop policy if exists arena_matches_select_participant on public.arena_matches;
create policy arena_matches_select_participant on public.arena_matches
  for select to authenticated
  using (auth.uid() = host_id or auth.uid() = guest_id);
revoke insert, update, delete on public.arena_matches from anon, authenticated;
revoke select on public.arena_matches from anon;

create index if not exists idx_arena_matches_status_updated on public.arena_matches (status, updated_at desc);
create index if not exists idx_arena_matches_host on public.arena_matches (host_id, created_at desc);
create index if not exists idx_arena_matches_guest on public.arena_matches (guest_id, created_at desc);

-- 3) BẢNG BÍ MẬT CỦA TRẬN (KẾ HOẠCH AI – CHẶN ĐỌC TỪ CLIENT)
create table if not exists public.arena_match_secrets (
  match_id uuid primary key references public.arena_matches(id) on delete cascade,
  ai_plan jsonb not null default '[]'::jsonb
);
alter table public.arena_match_secrets enable row level security;
revoke all on public.arena_match_secrets from anon, authenticated;

-- 4) BẢNG CÂU TRẢ LỜI (CHỐNG GỬI TRÙNG BẰNG KHÓA CHÍNH)
create table if not exists public.arena_answers (
  match_id uuid not null references public.arena_matches(id) on delete cascade,
  user_id uuid not null,
  q_index int not null check (q_index >= 0 and q_index < 15),
  choice_index int not null check (choice_index >= 0 and choice_index <= 3),
  is_correct boolean not null,
  elapsed_ms int not null,
  points int not null,
  answered_at timestamptz not null default now(),
  primary key (match_id, user_id, q_index)
);
alter table public.arena_answers enable row level security;
drop policy if exists arena_answers_select_own_or_finished on public.arena_answers;
create policy arena_answers_select_own_or_finished on public.arena_answers
  for select to authenticated
  using (
    auth.uid() = user_id
    or exists (
      select 1 from public.arena_matches m
      where m.id = match_id
        and m.status = 'finished'
        and (m.host_id = auth.uid() or m.guest_id = auth.uid())
    )
  );
revoke insert, update, delete on public.arena_answers from anon, authenticated;
revoke select on public.arena_answers from anon;

-- 5) BẢNG HÀNG CHỜ GHÉP NHANH (QUICK MATCH)
create table if not exists public.arena_queue (
  user_id uuid primary key,
  display_name text not null,
  subject text not null,
  difficulty text not null check (difficulty in ('beginner','intermediate','advanced','expert')),
  q_count int not null default 10 check (q_count between 10 and 15),
  q_duration int not null default 20 check (q_duration between 10 and 60),
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.arena_queue enable row level security;
drop policy if exists arena_queue_select_own on public.arena_queue;
create policy arena_queue_select_own on public.arena_queue
  for select to authenticated
  using (auth.uid() = user_id);
revoke insert, update, delete on public.arena_queue from anon, authenticated;
revoke select on public.arena_queue from anon;

-- 6) BẢNG GIỚI HẠN TẦN SUẤT (RATE LIMIT)
create table if not exists public.arena_rate_limits (
  user_id uuid not null,
  action text not null,
  last_at timestamptz not null default now(),
  primary key (user_id, action)
);
alter table public.arena_rate_limits enable row level security;
revoke all on public.arena_rate_limits from anon, authenticated;

-- BẬT SUPABASE REALTIME CHO BẢNG TRẬN ĐẤU (AN TOÀN NẾU ĐÃ TỒN TẠI)
do $$
begin
  alter publication supabase_realtime add table public.arena_matches;
exception when others then
  null;
end $$;

-- =========================================================================
-- HÀM TIỆN ÍCH NỘI BỘ (KHÔNG CHO CLIENT GỌI TRỰC TIẾP)
-- =========================================================================
create or replace function public._arena_clean_name(p_name text)
returns text language sql immutable set search_path = public as $$
  select left(coalesce(nullif(btrim(regexp_replace(coalesce(p_name,''), '[<>"''`]', '', 'g')), ''), 'Học sinh Bloomi'), 32);
$$;
revoke all on function public._arena_clean_name(text) from public, anon, authenticated;

create or replace function public._arena_rate_check(p_uid uuid, p_action text, p_min_ms int)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_last timestamptz;
begin
  select last_at into v_last from public.arena_rate_limits where user_id = p_uid and action = p_action for update;
  if found and (extract(epoch from (now() - v_last)) * 1000) < p_min_ms then
    return false;
  end if;
  insert into public.arena_rate_limits(user_id, action, last_at)
  values (p_uid, p_action, now())
  on conflict (user_id, action) do update set last_at = excluded.last_at;
  return true;
end;
$$;
revoke all on function public._arena_rate_check(uuid, text, int) from public, anon, authenticated;

create or replace function public._arena_score_answer(p_correct boolean, p_elapsed_ms int, p_duration_sec int, p_wrong_streak int)
returns int language sql immutable set search_path = public as $$
  select case
    when not p_correct then 0
    when p_wrong_streak >= 3 then 100
    else 100 + greatest(0, least(20, round(20.0 * (1.0 - (greatest(300, least(p_duration_sec * 1000, p_elapsed_ms))::numeric / greatest(1, p_duration_sec * 1000)::numeric)))::int))
  end;
$$;
revoke all on function public._arena_score_answer(boolean, int, int, int) from public, anon, authenticated;

create or replace function public._arena_pick_questions(p_subject text, p_difficulty text, p_count int)
returns text[] language plpgsql security definer set search_path = public as $$
declare
  v_n int := greatest(10, least(15, coalesce(p_count, 10)));
  v_diff text := case when p_difficulty in ('beginner','intermediate','advanced','expert') then p_difficulty else 'intermediate' end;
  v_idx int := case v_diff when 'beginner' then 0 when 'intermediate' then 1 when 'advanced' then 2 else 3 end;
  v_ids text[];
begin
  if coalesce(p_subject, 'mixed') = 'mixed' then
    select array_agg(id order by grp, rnd) into v_ids from (
      select id, case when difficulty = v_diff then 0 else 1 end as grp, random() as rnd
      from public.arena_questions
      order by grp, rnd
      limit v_n
    ) s;
  else
    select array_agg(id order by grp, rnd) into v_ids from (
      select id,
        case
          when subject = p_subject and difficulty = v_diff then 0
          when subject = p_subject and abs((case difficulty when 'beginner' then 0 when 'intermediate' then 1 when 'advanced' then 2 else 3 end) - v_idx) = 1 then 1
          when subject = p_subject then 2
          else 3
        end as grp,
        random() as rnd
      from public.arena_questions
      order by grp, rnd
      limit v_n
    ) s;
  end if;
  return v_ids;
end;
$$;
revoke all on function public._arena_pick_questions(text, text, int) from public, anon, authenticated;

create or replace function public._arena_build_state(p_match_id uuid, p_uid uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  m public.arena_matches;
  v_side text;
  v_questions jsonb;
  v_my_answers jsonb;
  v_opp_answers jsonb := '[]'::jsonb;
  v_ai_plan jsonb := '[]'::jsonb;
begin
  select * into m from public.arena_matches where id = p_match_id;
  if not found then
    raise exception 'MATCH_NOT_FOUND';
  end if;
  if m.host_id = p_uid then
    v_side := 'host';
  elsif m.guest_id = p_uid then
    v_side := 'guest';
  else
    raise exception 'FORBIDDEN';
  end if;

  if m.status = 'finished' and m.mode = 'ai' then
    select ai_plan into v_ai_plan from public.arena_match_secrets where match_id = m.id;
  end if;

  -- Khong tiet lo correct_index / explanation / source_ref truoc khi tran ket thuc
  select coalesce(jsonb_agg(jsonb_build_object(
    'q_index', u.ord - 1,
    'id', q.id,
    'subject', q.subject,
    'difficulty', q.difficulty,
    'q_type', q.q_type,
    'prompt', q.prompt,
    'options', q.options
  ) || case when m.status = 'finished' then jsonb_build_object(
    'correct_index', q.correct_index,
    'explanation', q.explanation,
    'source_ref', q.source_ref
  ) else '{}'::jsonb end order by u.ord), '[]'::jsonb)
  into v_questions
  from unnest(m.question_ids) with ordinality as u(qid, ord)
  join public.arena_questions q on q.id = u.qid;

  select coalesce(jsonb_agg(jsonb_build_object(
    'q_index', a.q_index,
    'choice_index', a.choice_index,
    'is_correct', a.is_correct,
    'elapsed_ms', a.elapsed_ms,
    'points', a.points
  ) order by a.q_index), '[]'::jsonb)
  into v_my_answers
  from public.arena_answers a
  where a.match_id = m.id and a.user_id = p_uid;

  if m.status = 'finished' and m.mode in ('pvp','quick') then
    select coalesce(jsonb_agg(jsonb_build_object(
      'q_index', a.q_index,
      'choice_index', a.choice_index,
      'is_correct', a.is_correct,
      'elapsed_ms', a.elapsed_ms,
      'points', a.points
    ) order by a.q_index), '[]'::jsonb)
    into v_opp_answers
    from public.arena_answers a
    where a.match_id = m.id and a.user_id <> p_uid;
  end if;

  return jsonb_build_object(
    'id', m.id,
    'room_code', m.room_code,
    'mode', m.mode,
    'subject', m.subject,
    'difficulty', m.difficulty,
    'q_count', m.q_count,
    'q_duration', m.q_duration,
    'status', m.status,
    'my_side', v_side,
    'host_name', m.host_name,
    'guest_name', case when m.mode = 'ai' then m.ai_name else m.guest_name end,
    'host_ready', m.host_ready,
    'guest_ready', case when m.mode = 'ai' then true else m.guest_ready end,
    'host_score', m.host_score,
    'guest_score', case when m.mode = 'ai' then m.ai_score else m.guest_score end,
    'host_correct', m.host_correct,
    'guest_correct', case when m.mode = 'ai' then m.ai_correct else m.guest_correct end,
    'host_answered', m.host_answered,
    'guest_answered', case when m.mode = 'ai' then m.ai_answered else m.guest_answered end,
    'ai_difficulty', m.ai_difficulty,
    'winner_side', m.winner_side,
    'end_reason', m.end_reason,
    'started_at', m.started_at,
    'finished_at', m.finished_at,
    'questions', v_questions,
    'my_answers', v_my_answers,
    'opp_answers', case when m.mode = 'ai' and m.status = 'finished' then coalesce(v_ai_plan, '[]'::jsonb) else v_opp_answers end
  );
end;
$$;
revoke all on function public._arena_build_state(uuid, uuid) from public, anon, authenticated;

-- =========================================================================
-- PUBLIC RPCs CHO NGUOI DUNG DA DANG NHAP
-- =========================================================================

-- 1. Tao tran dau (pvp phong rieng hoac dau voi AI)
create or replace function public.arena_create_match(
  p_mode text,
  p_subject text,
  p_difficulty text,
  p_q_count int,
  p_q_duration int,
  p_display_name text default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_name text := public._arena_clean_name(p_display_name);
  v_mode text := case when p_mode = 'ai' then 'ai' else 'pvp' end;
  v_subj text := coalesce(nullif(p_subject, ''), 'mixed');
  v_diff text := case when p_difficulty in ('beginner','intermediate','advanced','expert') then p_difficulty else 'intermediate' end;
  v_cnt int := greatest(10, least(15, coalesce(p_q_count, 10)));
  v_dur int := greatest(10, least(60, coalesce(p_q_duration, 20)));
  v_qids text[];
  v_code text;
  v_mid uuid;
  v_ai_name text;
  v_ai_acc numeric;
  v_plan jsonb := '[]'::jsonb;
  v_i int;
  v_is_ok boolean;
  v_ms int;
  v_pts int;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public._arena_rate_check(v_uid, 'create_match', 800) then
    raise exception 'RATE_LIMITED';
  end if;

  if v_subj not in ('mixed','math','physics','chemistry','biology','english','literature','history','geography','informatics') then
    v_subj := 'mixed';
  end if;

  v_qids := public._arena_pick_questions(v_subj, v_diff, v_cnt);

  if v_mode = 'pvp' then
    loop
      v_code := upper(substr(replace(replace(encode(gen_random_bytes(6), 'base64'), '+', 'A'), '/', 'B'), 1, 6));
      exit when not exists (select 1 from public.arena_matches where room_code = v_code and status in ('waiting','active'));
    end loop;

    insert into public.arena_matches (
      room_code, mode, subject, difficulty, q_count, q_duration, status,
      host_id, host_name, host_ready, question_ids
    ) values (
      v_code, 'pvp', v_subj, v_diff, array_length(v_qids, 1), v_dur, 'waiting',
      v_uid, v_name, false, v_qids
    ) returning id into v_mid;
  else
    v_ai_acc := case v_diff when 'beginner' then 0.55 when 'intermediate' then 0.72 when 'advanced' then 0.85 else 0.94 end;
    v_ai_name := case v_diff
      when 'beginner' then 'AI Mạ Non'
      when 'intermediate' then 'AI Bông Xanh'
      when 'advanced' then 'AI Hạt Vàng'
      else 'AI Học Giả'
    end;

    insert into public.arena_matches (
      mode, subject, difficulty, q_count, q_duration, status,
      host_id, host_name, host_ready, guest_ready,
      ai_name, ai_difficulty, question_ids, started_at
    ) values (
      'ai', v_subj, v_diff, array_length(v_qids, 1), v_dur, 'active',
      v_uid, v_name, true, true,
      v_ai_name, v_diff, v_qids, now()
    ) returning id into v_mid;

    for v_i in 0 .. (array_length(v_qids, 1) - 1) loop
      v_is_ok := random() < v_ai_acc;
      v_ms := greatest(1500, least(v_dur * 1000 - 500, round(v_dur * 1000 * (0.28 + random() * 0.45))::int));
      v_pts := public._arena_score_answer(v_is_ok, v_ms, v_dur, 0);
      v_plan := v_plan || jsonb_build_array(jsonb_build_object(
        'q_index', v_i,
        'is_correct', v_is_ok,
        'elapsed_ms', v_ms,
        'points', v_pts
      ));
    end loop;
    insert into public.arena_match_secrets (match_id, ai_plan) values (v_mid, v_plan);
  end if;

  return public._arena_build_state(v_mid, v_uid);
end;
$$;
revoke all on function public.arena_create_match(text, text, text, int, int, text) from public, anon;
grant execute on function public.arena_create_match(text, text, text, int, int, text) to authenticated;

-- 2. Vao phong rieng bang ma
create or replace function public.arena_join_room(p_room_code text, p_display_name text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_code text := upper(btrim(coalesce(p_room_code, '')));
  v_name text := public._arena_clean_name(p_display_name);
  m public.arena_matches;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if length(v_code) < 4 then raise exception 'INVALID_CODE'; end if;

  select * into m from public.arena_matches
  where room_code = v_code and mode = 'pvp'
  order by created_at desc limit 1 for update;

  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if m.host_id = v_uid or m.guest_id = v_uid then
    return public._arena_build_state(m.id, v_uid);
  end if;
  if m.status <> 'waiting' or m.guest_id is not null then
    raise exception 'ROOM_FULL';
  end if;

  update public.arena_matches
  set guest_id = v_uid, guest_name = v_name, guest_ready = false, guest_seen_at = now(), updated_at = now()
  where id = m.id;

  return public._arena_build_state(m.id, v_uid);
end;
$$;
revoke all on function public.arena_join_room(text, text) from public, anon;
grant execute on function public.arena_join_room(text, text) to authenticated;

-- 3. San sang & tu dong bat dau khi ca hai san sang
create or replace function public.arena_set_ready(p_match_id uuid, p_ready boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  m public.arena_matches;
  v_hr boolean;
  v_gr boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into m from public.arena_matches where id = p_match_id for update;
  if not found then raise exception 'MATCH_NOT_FOUND'; end if;
  if m.status <> 'waiting' then return public._arena_build_state(m.id, v_uid); end if;

  v_hr := m.host_ready;
  v_gr := m.guest_ready;
  if m.host_id = v_uid then
    v_hr := coalesce(p_ready, false);
  elsif m.guest_id = v_uid then
    v_gr := coalesce(p_ready, false);
  else
    raise exception 'FORBIDDEN';
  end if;

  if v_hr and v_gr and m.guest_id is not null then
    update public.arena_matches
    set host_ready = true, guest_ready = true, status = 'active',
        started_at = now(), host_seen_at = now(), guest_seen_at = now(), updated_at = now()
    where id = m.id;
  else
    update public.arena_matches
    set host_ready = v_hr, guest_ready = v_gr,
        host_seen_at = case when m.host_id = v_uid then now() else m.host_seen_at end,
        guest_seen_at = case when m.guest_id = v_uid then now() else m.guest_seen_at end,
        updated_at = now()
    where id = m.id;
  end if;

  return public._arena_build_state(m.id, v_uid);
end;
$$;
revoke all on function public.arena_set_ready(uuid, boolean) from public, anon;
grant execute on function public.arena_set_ready(uuid, boolean) to authenticated;

-- 4. Ghep tran nhanh (Quick Match)
create or replace function public.arena_quick_queue(
  p_action text,
  p_subject text default 'mixed',
  p_difficulty text default 'intermediate',
  p_q_count int default 10,
  p_q_duration int default 20,
  p_display_name text default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_name text := public._arena_clean_name(p_display_name);
  v_subj text := coalesce(nullif(p_subject, ''), 'mixed');
  v_diff text := case when p_difficulty in ('beginner','intermediate','advanced','expert') then p_difficulty else 'intermediate' end;
  v_cnt int := greatest(10, least(15, coalesce(p_q_count, 10)));
  v_dur int := greatest(10, least(60, coalesce(p_q_duration, 20)));
  v_opp public.arena_queue;
  v_existing uuid;
  v_qids text[];
  v_mid uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  delete from public.arena_queue where updated_at < now() - interval '25 seconds';

  if p_action = 'cancel' then
    delete from public.arena_queue where user_id = v_uid;
    return jsonb_build_object('queued', false, 'matched', false);
  end if;

  select id into v_existing from public.arena_matches
  where mode = 'quick' and status = 'active'
    and (host_id = v_uid or guest_id = v_uid)
    and started_at > now() - interval '15 minutes'
  order by started_at desc limit 1;
  if found then
    delete from public.arena_queue where user_id = v_uid;
    return jsonb_build_object('queued', false, 'matched', true, 'state', public._arena_build_state(v_existing, v_uid));
  end if;

  if v_subj not in ('mixed','math','physics','chemistry','biology','english','literature','history','geography','informatics') then
    v_subj := 'mixed';
  end if;

  if p_action = 'join' then
    insert into public.arena_queue(user_id, display_name, subject, difficulty, q_count, q_duration, joined_at, updated_at)
    values (v_uid, v_name, v_subj, v_diff, v_cnt, v_dur, now(), now())
    on conflict (user_id) do update set
      display_name = excluded.display_name,
      subject = excluded.subject,
      difficulty = excluded.difficulty,
      q_count = excluded.q_count,
      q_duration = excluded.q_duration,
      updated_at = now();
  else
    update public.arena_queue set updated_at = now() where user_id = v_uid;
  end if;

  select * into v_opp from public.arena_queue
  where user_id <> v_uid
    and difficulty = v_diff
    and (subject = v_subj or subject = 'mixed' or v_subj = 'mixed')
  order by joined_at asc
  limit 1
  for update skip locked;

  if found then
    declare
      v_final_subj text := case when v_subj = v_opp.subject then v_subj when v_subj = 'mixed' then v_opp.subject else v_subj end;
      v_final_cnt int := least(v_cnt, v_opp.q_count);
      v_final_dur int := least(v_dur, v_opp.q_duration);
    begin
      delete from public.arena_queue where user_id in (v_uid, v_opp.user_id);
      v_qids := public._arena_pick_questions(v_final_subj, v_diff, v_final_cnt);
      insert into public.arena_matches (
        mode, subject, difficulty, q_count, q_duration, status,
        host_id, guest_id, host_name, guest_name,
        host_ready, guest_ready, host_seen_at, guest_seen_at,
        question_ids, started_at
      ) values (
        'quick', v_final_subj, v_diff, array_length(v_qids, 1), v_final_dur, 'active',
        v_opp.user_id, v_uid, v_opp.display_name, v_name,
        true, true, now(), now(),
        v_qids, now()
      ) returning id into v_mid;
      return jsonb_build_object('queued', false, 'matched', true, 'state', public._arena_build_state(v_mid, v_uid));
    end;
  end if;

  return jsonb_build_object('queued', true, 'matched', false);
end;
$$;
revoke all on function public.arena_quick_queue(text, text, text, int, int, text) from public, anon;
grant execute on function public.arena_quick_queue(text, text, text, int, int, text) to authenticated;

-- 5. Nop dap an (tinh diem server-side, chong trung lap, uu tien chinh xac)
create or replace function public.arena_submit_answer(
  p_match_id uuid,
  p_q_index int,
  p_choice_index int,
  p_elapsed_ms int
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  m public.arena_matches;
  v_side text;
  v_qid text;
  q public.arena_questions;
  v_correct boolean;
  v_elapsed int;
  v_streak int;
  v_pts int;
  v_plan jsonb;
  v_ai_item jsonb;
  v_winner text;
  v_hscore int; v_gscore int; v_hcorr int; v_gcorr int; v_hans int; v_gans int;
  v_hstr int; v_gstr int; v_ascore int; v_acorr int; v_aans int;
  v_done boolean := false;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public._arena_rate_check(v_uid, 'submit_answer', 250) then
    raise exception 'RATE_LIMITED';
  end if;

  select * into m from public.arena_matches where id = p_match_id for update;
  if not found then raise exception 'MATCH_NOT_FOUND'; end if;
  if m.host_id = v_uid then v_side := 'host';
  elsif m.guest_id = v_uid then v_side := 'guest';
  else raise exception 'FORBIDDEN'; end if;

  if m.status <> 'active' then
    return jsonb_build_object('duplicate', false, 'closed', true, 'state', public._arena_build_state(m.id, v_uid));
  end if;
  if p_q_index < 0 or p_q_index >= m.q_count then
    raise exception 'INVALID_Q_INDEX';
  end if;

  v_qid := m.question_ids[p_q_index + 1];
  select * into q from public.arena_questions where id = v_qid;
  if not found then raise exception 'QUESTION_NOT_FOUND'; end if;
  if p_choice_index < 0 or p_choice_index >= array_length(q.options, 1) then
    raise exception 'INVALID_CHOICE';
  end if;

  v_elapsed := greatest(300, least(m.q_duration * 1000, coalesce(p_elapsed_ms, m.q_duration * 1000)));
  v_correct := (p_choice_index = q.correct_index);
  v_streak := case when v_side = 'host' then m.host_wrong_streak else m.guest_wrong_streak end;
  v_pts := public._arena_score_answer(v_correct, v_elapsed, m.q_duration, v_streak);

  insert into public.arena_answers(match_id, user_id, q_index, choice_index, is_correct, elapsed_ms, points)
  values (m.id, v_uid, p_q_index, p_choice_index, v_correct, v_elapsed, v_pts)
  on conflict (match_id, user_id, q_index) do nothing;

  if not found then
    return jsonb_build_object('duplicate', true, 'state', public._arena_build_state(m.id, v_uid));
  end if;

  v_hscore := m.host_score; v_gscore := m.guest_score;
  v_hcorr := m.host_correct; v_gcorr := m.guest_correct;
  v_hans := m.host_answered; v_gans := m.guest_answered;
  v_hstr := m.host_wrong_streak; v_gstr := m.guest_wrong_streak;
  v_ascore := m.ai_score; v_acorr := m.ai_correct; v_aans := m.ai_answered;

  if v_side = 'host' then
    v_hscore := v_hscore + v_pts;
    v_hcorr := v_hcorr + case when v_correct then 1 else 0 end;
    v_hans := v_hans + 1;
    v_hstr := case when v_correct then 0 else v_hstr + 1 end;
  else
    v_gscore := v_gscore + v_pts;
    v_gcorr := v_gcorr + case when v_correct then 1 else 0 end;
    v_gans := v_gans + 1;
    v_gstr := case when v_correct then 0 else v_gstr + 1 end;
  end if;

  if m.mode = 'ai' then
    select ai_plan into v_plan from public.arena_match_secrets where match_id = m.id;
    select elem into v_ai_item from jsonb_array_elements(coalesce(v_plan, '[]'::jsonb)) elem
    where (elem->>'q_index')::int = p_q_index limit 1;
    if v_ai_item is not null then
      v_ascore := v_ascore + coalesce((v_ai_item->>'points')::int, 0);
      v_acorr := v_acorr + case when coalesce((v_ai_item->>'is_correct')::boolean, false) then 1 else 0 end;
      v_aans := v_aans + 1;
    end if;
    if v_hans >= m.q_count then
      v_done := true;
      v_winner := case
        when v_hcorr > v_acorr then 'host'
        when v_acorr > v_hcorr then 'ai'
        when v_hscore > v_ascore then 'host'
        when v_ascore > v_hscore then 'ai'
        else 'draw'
      end;
    end if;
  else
    if v_hans >= m.q_count and v_gans >= m.q_count then
      v_done := true;
      v_winner := case
        when v_hcorr > v_gcorr then 'host'
        when v_gcorr > v_hcorr then 'guest'
        when v_hscore > v_gscore then 'host'
        when v_gscore > v_hscore then 'guest'
        else 'draw'
      end;
    end if;
  end if;

  update public.arena_matches set
    host_score = v_hscore, guest_score = v_gscore,
    host_correct = v_hcorr, guest_correct = v_gcorr,
    host_answered = v_hans, guest_answered = v_gans,
    host_wrong_streak = v_hstr, guest_wrong_streak = v_gstr,
    ai_score = v_ascore, ai_correct = v_acorr, ai_answered = v_aans,
    host_seen_at = case when v_side = 'host' then now() else host_seen_at end,
    guest_seen_at = case when v_side = 'guest' then now() else guest_seen_at end,
    status = case when v_done then 'finished' else 'active' end,
    winner_side = case when v_done then v_winner else winner_side end,
    end_reason = case when v_done then 'completed' else end_reason end,
    finished_at = case when v_done then now() else finished_at end,
    updated_at = now()
  where id = m.id;

  return jsonb_build_object(
    'duplicate', false,
    'is_correct', v_correct,
    'points', v_pts,
    'state', public._arena_build_state(m.id, v_uid)
  );
end;
$$;
revoke all on function public.arena_submit_answer(uuid, int, int, int) from public, anon;
grant execute on function public.arena_submit_answer(uuid, int, int, int) to authenticated;

-- 6. Lay trang thai tran & xu ly mat ket noi / het gio
create or replace function public.arena_get_match(p_match_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  m public.arena_matches;
  v_side text;
  v_opp_seen timestamptz;
  v_winner text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into m from public.arena_matches where id = p_match_id for update;
  if not found then raise exception 'MATCH_NOT_FOUND'; end if;
  if m.host_id = v_uid then v_side := 'host'; v_opp_seen := m.guest_seen_at;
  elsif m.guest_id = v_uid then v_side := 'guest'; v_opp_seen := m.host_seen_at;
  else raise exception 'FORBIDDEN'; end if;

  update public.arena_matches set
    host_seen_at = case when v_side = 'host' then now() else host_seen_at end,
    guest_seen_at = case when v_side = 'guest' then now() else guest_seen_at end
  where id = m.id;

  if m.status = 'active' and m.mode in ('pvp','quick') and m.started_at is not null then
    if v_opp_seen is not null and (now() - v_opp_seen) > interval '35 seconds' and (now() - m.started_at) > interval '20 seconds' then
      update public.arena_matches set
        status = 'finished', winner_side = v_side, end_reason = 'disconnect', finished_at = now(), updated_at = now()
      where id = m.id;
    elsif (now() - m.started_at) > make_interval(secs => (m.q_count * m.q_duration + 30)) then
      v_winner := case
        when m.host_correct > m.guest_correct then 'host'
        when m.guest_correct > m.host_correct then 'guest'
        when m.host_score > m.guest_score then 'host'
        when m.guest_score > m.host_score then 'guest'
        else 'draw'
      end;
      update public.arena_matches set
        status = 'finished', winner_side = v_winner, end_reason = 'timeout', finished_at = now(), updated_at = now()
      where id = m.id;
    end if;
  end if;

  return public._arena_build_state(m.id, v_uid);
end;
$$;
revoke all on function public.arena_get_match(uuid) from public, anon;
grant execute on function public.arena_get_match(uuid) to authenticated;

-- 7. Roi tran / huy phong
create or replace function public.arena_leave_match(p_match_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  m public.arena_matches;
  v_side text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into m from public.arena_matches where id = p_match_id for update;
  if not found then raise exception 'MATCH_NOT_FOUND'; end if;
  if m.host_id = v_uid then v_side := 'host';
  elsif m.guest_id = v_uid then v_side := 'guest';
  else raise exception 'FORBIDDEN'; end if;

  if m.status = 'waiting' then
    if v_side = 'host' then
      update public.arena_matches set status = 'cancelled', end_reason = 'host_left', updated_at = now() where id = m.id;
    else
      update public.arena_matches set guest_id = null, guest_name = null, guest_ready = false, updated_at = now() where id = m.id;
    end if;
  elsif m.status = 'active' then
    update public.arena_matches set
      status = 'finished',
      winner_side = case when m.mode = 'ai' then 'ai' when v_side = 'host' then 'guest' else 'host' end,
      end_reason = 'forfeit',
      finished_at = now(),
      updated_at = now()
    where id = m.id;
  end if;

  return public._arena_build_state(m.id, v_uid);
end;
$$;
revoke all on function public.arena_leave_match(uuid) from public, anon;
grant execute on function public.arena_leave_match(uuid) to authenticated;

-- 8. Tong quan thong ke, lich su gan day & bang xep hang tuan (UTC+7, khong lo email/UUID)
create or replace function public.arena_get_overview()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_week_start timestamptz := (date_trunc('week', timezone('Asia/Ho_Chi_Minh', now())) at time zone 'Asia/Ho_Chi_Minh');
  v_total int := 0;
  v_wins int := 0;
  v_losses int := 0;
  v_draws int := 0;
  v_corr bigint := 0;
  v_qs bigint := 0;
  v_best_acc numeric := 0;
  v_cur_streak int := 0;
  v_best_streak int := 0;
  v_streak_active boolean := true;
  v_run int := 0;
  v_recent jsonb := '[]'::jsonb;
  v_board jsonb := '[]'::jsonb;
  r record;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  for r in
    select id, mode, subject, difficulty, q_count, winner_side, end_reason, finished_at,
      case when host_id = v_uid then 'host' else 'guest' end as my_side,
      case when host_id = v_uid then host_score else guest_score end as my_score,
      case when mode = 'ai' then ai_score when host_id = v_uid then guest_score else host_score end as opp_score,
      case when host_id = v_uid then host_correct else guest_correct end as my_correct,
      case when mode = 'ai' then ai_name when host_id = v_uid then coalesce(guest_name, 'Đối thủ') else host_name end as opp_name
    from public.arena_matches
    where status = 'finished' and (host_id = v_uid or guest_id = v_uid)
    order by finished_at desc nulls last
  loop
    v_total := v_total + 1;
    v_corr := v_corr + r.my_correct;
    v_qs := v_qs + r.q_count;
    if r.q_count >= 10 then
      v_best_acc := greatest(v_best_acc, (r.my_correct::numeric / r.q_count::numeric) * 100);
    end if;
    if r.winner_side = r.my_side then
      v_wins := v_wins + 1;
      if v_streak_active then v_cur_streak := v_cur_streak + 1; end if;
    elsif r.winner_side = 'draw' then
      v_draws := v_draws + 1;
      v_streak_active := false;
    else
      v_losses := v_losses + 1;
      v_streak_active := false;
    end if;
  end loop;

  for r in
    select winner_side, case when host_id = v_uid then 'host' else 'guest' end as my_side
    from public.arena_matches
    where status = 'finished' and (host_id = v_uid or guest_id = v_uid)
    order by finished_at asc nulls first
  loop
    if r.winner_side = r.my_side then
      v_run := v_run + 1;
      v_best_streak := greatest(v_best_streak, v_run);
    else
      v_run := 0;
    end if;
  end loop;

  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) into v_recent from (
    select id, mode, subject, difficulty, q_count,
      case when host_id = v_uid then host_score else guest_score end as my_score,
      case when mode = 'ai' then ai_score when host_id = v_uid then guest_score else host_score end as opp_score,
      case when host_id = v_uid then host_correct else guest_correct end as my_correct,
      case when mode = 'ai' then ai_name when host_id = v_uid then coalesce(guest_name, 'Đối thủ') else host_name end as opp_name,
      case when winner_side = 'draw' then 'draw' when winner_side = (case when host_id = v_uid then 'host' else 'guest' end) then 'win' else 'loss' end as result,
      finished_at
    from public.arena_matches
    where status = 'finished' and (host_id = v_uid or guest_id = v_uid)
    order by finished_at desc nulls last
    limit 10
  ) t;

  select coalesce(jsonb_agg(row_to_json(lb)), '[]'::jsonb) into v_board from (
    select
      public._arena_clean_name(max(player_name)) as name,
      count(*)::int as matches,
      sum(case when is_win then 1 else 0 end)::int as wins,
      round(case when sum(q_count) > 0 then (sum(corr)::numeric / sum(q_count)::numeric) * 100 else 0 end)::int as accuracy,
      sum(score)::int as points
    from (
      select host_id as uid, host_name as player_name, q_count, host_correct as corr, host_score as score, (winner_side = 'host') as is_win
      from public.arena_matches
      where status = 'finished' and finished_at >= v_week_start
      union all
      select guest_id as uid, guest_name as player_name, q_count, guest_correct as corr, guest_score as score, (winner_side = 'guest') as is_win
      from public.arena_matches
      where status = 'finished' and guest_id is not null and finished_at >= v_week_start
    ) p
    group by uid
    order by wins desc, accuracy desc, points desc
    limit 15
  ) lb;

  return jsonb_build_object(
    'stats', jsonb_build_object(
      'total', v_total,
      'wins', v_wins,
      'losses', v_losses,
      'draws', v_draws,
      'win_rate', case when v_total > 0 then round((v_wins::numeric / v_total::numeric) * 100)::int else 0 end,
      'accuracy', case when v_qs > 0 then round((v_corr::numeric / v_qs::numeric) * 100)::int else 0 end,
      'best_10q_accuracy', round(v_best_acc)::int,
      'win_streak', v_cur_streak,
      'best_win_streak', v_best_streak
    ),
    'recent', v_recent,
    'leaderboard', v_board,
    'week_start', v_week_start
  );
end;
$$;
revoke all on function public.arena_get_overview() from public, anon;
grant execute on function public.arena_get_overview() to authenticated;

-- =========================================================================
-- DỮ LIỆU 144 CÂU HỎI HỌC THUẬT ĐÃ KIỂM CHỨNG (GDPT 2018 & GIÁO TRÌNH CHUẨN)
-- =========================================================================
insert into public.arena_questions (id, subject, difficulty, q_type, prompt, options, correct_index, explanation, source_ref)
values
  ('math-b1', 'math', 'beginner', 'mcq', 'Giá trị của biểu thức 2³ + 4 × 3 bằng bao nhiêu?', array['20', '36', '18', '14']::text[], 0, 'Tính lũy thừa trước: 2³ = 8. Sau đó nhân: 4 × 3 = 12. Cuối cùng cộng: 8 + 12 = 20.', 'SGK Toán 6 – Kết nối tri thức (Thứ tự thực hiện phép tính)'),
  ('math-b2', 'math', 'beginner', 'mcq', 'Tổng ba góc trong của một tam giác phẳng luôn bằng bao nhiêu độ?', array['90°', '180°', '270°', '360°']::text[], 1, 'Theo định lý tổng ba góc trong tam giác (hình học Euclid), tổng số đo ba góc trong luôn bằng 180°.', 'SGK Toán 7 – Kết nối tri thức (Tổng các góc trong một tam giác)'),
  ('math-b3', 'math', 'beginner', 'mcq', 'Nghiệm của phương trình 3x − 9 = 0 là:', array['x = −3', 'x = 0', 'x = 3', 'x = 9']::text[], 2, '3x − 9 = 0 ⇔ 3x = 9 ⇔ x = 3.', 'SGK Toán 8 – Kết nối tri thức (Phương trình bậc nhất một ẩn)'),
  ('math-b4', 'math', 'beginner', 'tf', 'Số 2 là số nguyên tố chẵn duy nhất.', array['Đúng', 'Sai']::text[], 0, 'Mọi số chẵn lớn hơn 2 đều chia hết cho 2 nên là hợp số. Chỉ có số 2 có đúng hai ước dương là 1 và 2.', 'SGK Toán 6 – Kết nối tri thức (Số nguyên tố)'),
  ('math-i1', 'math', 'intermediate', 'mcq', 'Một tam giác vuông có hai cạnh góc vuông dài 6 cm và 8 cm. Độ dài cạnh huyền là:', array['10 cm', '12 cm', '14 cm', '9 cm']::text[], 0, 'Theo định lý Pythagore: c² = 6² + 8² = 36 + 64 = 100 ⇒ c = 10 cm.', 'SGK Toán 8 – Kết nối tri thức (Định lý Pythagore)'),
  ('math-i2', 'math', 'intermediate', 'mcq', 'Đạo hàm của hàm số f(x) = x³ − 2x tại x = 2 bằng:', array['6', '10', '12', '8']::text[], 1, 'Ta có f''(x) = 3x² − 2. Thay x = 2: f''(2) = 3·2² − 2 = 12 − 2 = 10.', 'SGK Toán 11 – Kết nối tri thức (Quy tắc tính đạo hàm)'),
  ('math-i3', 'math', 'intermediate', 'mcq', 'Phương trình bậc hai x² − 5x + 6 = 0 có tập nghiệm là:', array['{−2; −3}', '{1; 6}', '{2; 3}', '{−1; 6}']::text[], 2, 'Phân tích thành nhân tử: (x − 2)(x − 3) = 0, suy ra x = 2 hoặc x = 3.', 'SGK Toán 9 – Kết nối tri thức (Phương trình bậc hai một ẩn)'),
  ('math-i4', 'math', 'intermediate', 'tf', 'Với mọi x > 0 và y > 0, ta có log₁₀(x·y) = log₁₀(x) · log₁₀(y).', array['Đúng', 'Sai']::text[], 1, 'Quy tắc đúng là log₁₀(x·y) = log₁₀(x) + log₁₀(y), không phải phép nhân.', 'SGK Toán 11 – Kết nối tri thức (Lôgarit)'),
  ('math-a1', 'math', 'advanced', 'mcq', 'Số cách xếp 5 quyển sách khác nhau thành một hàng ngang trên giá sách là:', array['25', '60', '120', '125']::text[], 2, 'Đây là số hoán vị của 5 phần tử: P₅ = 5! = 5 × 4 × 3 × 2 × 1 = 120.', 'SGK Toán 10 – Kết nối tri thức (Hoán vị, chỉnh hợp, tổ hợp)'),
  ('math-a2', 'math', 'advanced', 'mcq', 'Giá trị của tích phân ∫₀¹ 3x² dx bằng:', array['1', '2', '3', '3/2']::text[], 0, 'Nguyên hàm của 3x² là x³. Do đó ∫₀¹ 3x² dx = [x³]₀¹ = 1³ − 0³ = 1.', 'SGK Toán 12 – Kết nối tri thức (Tích phân)'),
  ('math-a3', 'math', 'advanced', 'mcq', 'Trong cấp số cộng (uₙ) có u₁ = 3 và công sai d = 4, số hạng u₁₀ bằng:', array['35', '39', '40', '43']::text[], 1, 'Công thức tổng quát: uₙ = u₁ + (n − 1)d. Vậy u₁₀ = 3 + 9 × 4 = 39.', 'SGK Toán 11 – Kết nối tri thức (Cấp số cộng)'),
  ('math-a4', 'math', 'advanced', 'tf', 'Hàm số y = sin(x) là hàm số lẻ trên ℝ.', array['Đúng', 'Sai']::text[], 0, 'Với mọi x ∈ ℝ, ta có sin(−x) = −sin(x) và tập xác định ℝ đối xứng qua 0 nên y = sin(x) là hàm số lẻ.', 'SGK Toán 11 – Kết nối tri thức (Hàm số lượng giác)'),
  ('math-e1', 'math', 'expert', 'mcq', 'Giá trị của giới hạn lim(x→0) [sin(3x) / x] bằng:', array['0', '1', '1/3', '3']::text[], 3, 'Viết lại: [sin(3x)/(3x)] · 3. Khi x→0, sin(3x)/(3x) → 1 nên giới hạn bằng 3.', 'SGK Toán 11 – Giải tích cơ bản (Giới hạn hàm lượng giác)'),
  ('math-e2', 'math', 'expert', 'mcq', 'Xác suất gieo hai con xúc xắc cân đối được tổng số chấm bằng 7 là:', array['1/6', '1/12', '5/36', '7/36']::text[], 0, 'Không gian mẫu có 6 × 6 = 36 kết quả. Các cặp tổng bằng 7: (1,6),(2,5),(3,4),(4,3),(5,2),(6,1) — có 6 cặp. Vậy P = 6/36 = 1/6.', 'SGK Toán 10 – Kết nối tri thức (Xác suất cổ điển)'),
  ('math-e3', 'math', 'expert', 'mcq', 'Cho vectơ u = (2; −1; 2). Độ dài |u| bằng:', array['√5', '3', '5', '√7']::text[], 1, '|u| = √(2² + (−1)² + 2²) = √(4 + 1 + 4) = √9 = 3.', 'SGK Toán 12 – Kết nối tri thức (Hệ tọa độ trong không gian)'),
  ('math-e4', 'math', 'expert', 'tf', 'Mọi ma trận vuông khả nghịch cấp n đều có định thức khác 0.', array['Đúng', 'Sai']::text[], 0, 'Định lý cơ bản của đại số tuyến tính: ma trận vuông A khả nghịch khi và chỉ khi det(A) ≠ 0.', 'Giáo trình Đại số tuyến tính (Định thức và ma trận nghịch đảo)'),
  ('phy-b1', 'physics', 'beginner', 'mcq', 'Đơn vị đo lực trong hệ đo lường quốc tế SI là:', array['Jun (J)', 'Oát (W)', 'Newton (N)', 'Pascal (Pa)']::text[], 2, 'Lực có đơn vị SI là Newton (kí hiệu N). 1 N = 1 kg·m/s².', 'SGK Khoa học tự nhiên 6 – Kết nối tri thức'),
  ('phy-b2', 'physics', 'beginner', 'mcq', 'Một xe đạp đi đều quãng đường 30 km trong 2 giờ. Tốc độ của xe là:', array['10 km/h', '15 km/h', '30 km/h', '60 km/h']::text[], 1, 'Áp dụng v = s / t = 30 / 2 = 15 km/h.', 'SGK Khoa học tự nhiên 7 – Kết nối tri thức (Tốc độ)'),
  ('phy-b3', 'physics', 'beginner', 'mcq', 'Theo định luật Ôm cho đoạn mạch chỉ có điện trở thuần, hệ thức đúng là:', array['I = U / R', 'I = U · R', 'U = R / I', 'R = U · I']::text[], 0, 'Cường độ dòng điện tỉ lệ thuận với hiệu điện thế hai đầu đoạn mạch và tỉ lệ nghịch với điện trở: I = U / R.', 'SGK Vật lý 9 / KHTN 9 – Định luật Ôm'),
  ('phy-b4', 'physics', 'beginner', 'tf', 'Âm thanh không thể truyền được trong chân không.', array['Đúng', 'Sai']::text[], 0, 'Sóng âm là sóng cơ học, cần môi trường vật chất (rắn, lỏng, khí) để lan truyền nên không truyền qua chân không.', 'SGK Khoa học tự nhiên 7 – Kết nối tri thức (Sóng âm)'),
  ('phy-i1', 'physics', 'intermediate', 'mcq', 'Tác dụng lực hợp lực 20 N lên vật khối lượng 4 kg. Gia tốc của vật là:', array['2 m/s²', '5 m/s²', '16 m/s²', '80 m/s²']::text[], 1, 'Theo định luật II Newton: F = m·a ⇒ a = F / m = 20 / 4 = 5 m/s².', 'SGK Vật lý 10 – Kết nối tri thức (Định luật II Newton)'),
  ('phy-i2', 'physics', 'intermediate', 'mcq', 'Một vật khối lượng 2 kg chuyển động với tốc độ 3 m/s có động năng là:', array['3 J', '6 J', '9 J', '18 J']::text[], 2, 'Động năng Wđ = (1/2)mv² = 0,5 × 2 × 3² = 9 J.', 'SGK Vật lý 10 – Kết nối tri thức (Động năng)'),
  ('phy-i3', 'physics', 'intermediate', 'mcq', 'Bóng đèn hoạt động ở hiệu điện thế 220 V có dòng điện 0,5 A đi qua. Công suất tiêu thụ là:', array['110 W', '220 W', '440 W', '55 W']::text[], 0, 'Công suất điện P = U·I = 220 × 0,5 = 110 W.', 'SGK Vật lý 11 – Kết nối tri thức (Công suất điện)'),
  ('phy-i4', 'physics', 'intermediate', 'tf', 'Trong dao động điều hòa, chu kỳ T và tần số f liên hệ theo công thức T = 1 / f.', array['Đúng', 'Sai']::text[], 0, 'Chu kỳ là thời gian thực hiện 1 dao động toàn phần, tần số là số dao động trong 1 giây, nên T = 1/f.', 'SGK Vật lý 11 – Kết nối tri thức (Dao động điều hòa)'),
  ('phy-a1', 'physics', 'advanced', 'mcq', 'Hai điện trở 6 Ω và 3 Ω mắc song song. Điện trở tương đương là:', array['9 Ω', '4,5 Ω', '2 Ω', '1,5 Ω']::text[], 2, 'Mắc song song: 1/R = 1/6 + 1/3 = 1/2 ⇒ R = 2 Ω.', 'SGK Vật lý 11 / KHTN 9 (Đoạn mạch song song)'),
  ('phy-a2', 'physics', 'advanced', 'mcq', 'Sóng cơ có tần số f = 50 Hz và bước sóng λ = 0,8 m. Tốc độ truyền sóng là:', array['20 m/s', '40 m/s', '62,5 m/s', '80 m/s']::text[], 1, 'Áp dụng công thức v = λ·f = 0,8 × 50 = 40 m/s.', 'SGK Vật lý 11 – Kết nối tri thức (Sóng cơ)'),
  ('phy-a3', 'physics', 'advanced', 'mcq', 'Tia sáng truyền từ không khí vào thủy tinh (chiết suất n = 1,5) với góc tới 30°. Giá trị sin r (góc khúc xạ) bằng:', array['1/3', '1/2', '3/4', '2/3']::text[], 0, 'Theo định luật Snell: n₁·sin i = n₂·sin r ⇒ 1 × 0,5 = 1,5 × sin r ⇒ sin r = 1/3.', 'SGK Vật lý 11 – Kết nối tri thức (Khúc xạ ánh sáng)'),
  ('phy-a4', 'physics', 'advanced', 'tf', 'Từ trường đều gây ra lực từ lên một điện tích đứng yên đặt trong nó.', array['Đúng', 'Sai']::text[], 1, 'Lực Lorentz có độ lớn F = |q|vBsinα. Khi điện tích đứng yên (v = 0) thì lực từ bằng 0.', 'SGK Vật lý 12 – Kết nối tri thức (Từ trường)'),
  ('phy-e1', 'physics', 'expert', 'mcq', 'Theo thuyết lượng tử ánh sáng, năng lượng của một photon có tần số f được tính bằng:', array['ε = h / f', 'ε = h · f', 'ε = h · f²', 'ε = h · c · f']::text[], 1, 'Hệ thức Planck: ε = h·f = h·c/λ, với h ≈ 6,626 × 10⁻³⁴ J·s.', 'SGK Vật lý 12 – Lượng tử ánh sáng'),
  ('phy-e2', 'physics', 'expert', 'mcq', 'Một con lắc đơn chiều dài l dao động nhỏ tại nơi có gia tốc g. Chu kỳ dao động là:', array['T = 2π√(g/l)', 'T = 2π√(l/g)', 'T = π√(l/g)', 'T = √(l/g)']::text[], 1, 'Chu kỳ dao động điều hòa của con lắc đơn: T = 2π√(l/g).', 'SGK Vật lý 11 – Kết nối tri thức (Con lắc đơn)'),
  ('phy-e3', 'physics', 'expert', 'mcq', 'Khi một lượng khí lí tưởng dãn nở đẳng nhiệt, đại lượng nào sau đây KHÔNG thay đổi?', array['Áp suất p', 'Thể tích V', 'Nhiệt độ tuyệt đối T', 'Khối lượng riêng ρ']::text[], 2, 'Quá trình đẳng nhiệt là quá trình biến đổi trạng thái khi nhiệt độ T được giữ không đổi (pV = hằng số).', 'SGK Vật lý 12 – Kết nối tri thức (Vật lý nhiệt & Khí lí tưởng)'),
  ('phy-e4', 'physics', 'expert', 'tf', 'Theo định luật I nhiệt động lực học (quy ước ΔU = A + Q), nếu hệ nhận nhiệt Q > 0 và không thực hiện hay nhận công (A = 0) thì nội năng ΔU tăng.', array['Đúng', 'Sai']::text[], 0, 'Khi A = 0 và Q > 0, ta có ΔU = Q > 0 nên nội năng của hệ tăng lên.', 'SGK Vật lý 12 – Kết nối tri thức (Định luật I nhiệt động lực học)'),
  ('che-b1', 'chemistry', 'beginner', 'mcq', 'Kí hiệu hóa học của nguyên tố Sắt là:', array['S', 'Si', 'Fe', 'Ir']::text[], 2, 'Sắt có tên Latinh là Ferrum, kí hiệu hóa học là Fe (số hiệu nguyên tử Z = 26).', 'SGK Khoa học tự nhiên 7 – Kết nối tri thức'),
  ('che-b2', 'chemistry', 'beginner', 'mcq', 'Ở 25°C, dung dịch trung tính (như nước tinh khiết) có giá trị pH bằng:', array['0', '5', '7', '14']::text[], 2, 'Thang pH từ 0 đến 14: pH < 7 là môi trường acid, pH = 7 trung tính, pH > 7 là môi trường base.', 'SGK Khoa học tự nhiên 8 – Kết nối tri thức (Thang pH)'),
  ('che-b3', 'chemistry', 'beginner', 'mcq', 'Số proton trong hạt nhân nguyên tử Carbon (Z = 6) là:', array['6', '12', '8', '14']::text[], 0, 'Số hiệu nguyên tử Z luôn bằng số proton trong hạt nhân nguyên tử. Với Carbon, Z = 6 nên có 6 proton.', 'SGK Khoa học tự nhiên 7 – Kết nối tri thức (Cấu tạo nguyên tử)'),
  ('che-b4', 'chemistry', 'beginner', 'tf', 'Khí oxygen (O₂) chiếm khoảng 21% thể tích không khí khô.', array['Đúng', 'Sai']::text[], 0, 'Không khí khô gồm xấp xỉ 78% N₂, 21% O₂ và ~1% khí khác (Ar, CO₂,...).', 'SGK Khoa học tự nhiên 6 – Kết nối tri thức (Không khí)'),
  ('che-i1', 'chemistry', 'intermediate', 'mcq', 'Khối lượng mol (M) của phân tử nước H₂O (H = 1, O = 16) là:', array['16 g/mol', '17 g/mol', '18 g/mol', '20 g/mol']::text[], 2, 'M(H₂O) = 2 × 1 + 16 = 18 g/mol.', 'SGK Khoa học tự nhiên 8 – Kết nối tri thức (Mol và khối lượng mol)'),
  ('che-i2', 'chemistry', 'intermediate', 'mcq', 'Phản ứng giữa HCl và NaOH tạo thành NaCl và H₂O thuộc loại phản ứng nào?', array['Phản ứng phân hủy', 'Phản ứng trung hòa', 'Phản ứng thế', 'Phản ứng cộng']::text[], 1, 'Acid mạnh (HCl) tác dụng với base (NaOH) tạo muối (NaCl) và nước gọi là phản ứng trung hòa.', 'SGK Khoa học tự nhiên 8 – Kết nối tri thức (Acid – Base)'),
  ('che-i3', 'chemistry', 'intermediate', 'mcq', 'Trong phân tử khí nitrogen (N₂), hai nguyên tử N liên kết với nhau bằng:', array['Một liên kết đơn', 'Một liên kết đôi', 'Một liên kết ba', 'Liên kết ion']::text[], 2, 'Mỗi nguyên tử N có 5 electron lớp ngoài cùng; để đạt cấu hình bền octet, hai nguyên tử N dùng chung 3 cặp electron (N≡N).', 'SGK Hóa học 10 – Kết nối tri thức (Liên kết cộng hóa trị)'),
  ('che-i4', 'chemistry', 'intermediate', 'tf', 'Trong phản ứng oxi hóa – khử, chất khử là chất nhường electron.', array['Đúng', 'Sai']::text[], 0, 'Chất khử nhường electron (số oxi hóa tăng); chất oxi hóa nhận electron (số oxi hóa giảm).', 'SGK Hóa học 10 – Kết nối tri thức (Phản ứng oxi hóa – khử)'),
  ('che-a1', 'chemistry', 'advanced', 'mcq', 'Ở điều kiện chuẩn (25°C, 1 bar), 1 mol khí lí tưởng chiếm thể tích xấp xỉ:', array['22,4 L', '24,79 L', '20,0 L', '18,0 L']::text[], 1, 'Theo SGK GDPT 2018 (điều kiện chuẩn 25°C, 1 bar), thể tích mol khí là 24,79 L (còn 22,4 L là ở 0°C, 1 atm).', 'SGK Hóa học 10 – Kết nối tri thức (Phản ứng hóa học)'),
  ('che-a2', 'chemistry', 'advanced', 'mcq', 'Nồng độ mol (CM) của 0,5 mol NaCl hòa tan trong 250 mL dung dịch là:', array['0,5 M', '1,0 M', '2,0 M', '4,0 M']::text[], 2, 'Đổi V = 250 mL = 0,25 L. CM = n / V = 0,5 / 0,25 = 2,0 M.', 'SGK Khoa học tự nhiên 8 – Nồng độ dung dịch'),
  ('che-a3', 'chemistry', 'advanced', 'mcq', 'Cấu hình electron của nguyên tử Sodium (Na, Z = 11) ở trạng thái cơ bản là:', array['1s² 2s² 2p⁶ 3s¹', '1s² 2s² 2p⁶ 3s²', '1s² 2s² 2p⁵ 3s²', '1s² 2s² 2p⁶ 3p¹']::text[], 0, 'Tổng số electron của Na bằng Z = 11: 2 + 2 + 6 + 1 = 11 electron.', 'SGK Hóa học 10 – Kết nối tri thức (Cấu trúc lớp vỏ electron)'),
  ('che-a4', 'chemistry', 'advanced', 'tf', 'Hydrocarbon no, mạch hở (alkane) có công thức tổng quát là CₙH₂ₙ (n ≥ 2).', array['Đúng', 'Sai']::text[], 1, 'Alkane có công thức tổng quát CₙH₂ₙ₊₂ (n ≥ 1). Công thức CₙH₂ₙ (n ≥ 2) là của alkene.', 'SGK Hóa học 11 – Kết nối tri thức (Alkane)'),
  ('che-e1', 'chemistry', 'expert', 'mcq', 'Chất xúc tác làm tăng tốc độ phản ứng hóa học bằng cách nào?', array['Tăng nhiệt độ của bình phản ứng', 'Giảm năng lượng hoạt hóa của phản ứng', 'Làm chuyển dịch cân bằng về phía thuận', 'Tăng số mol chất tham gia']::text[], 1, 'Chất xúc tác cung cấp con đường phản ứng có năng lượng hoạt hóa thấp hơn và không làm chuyển dịch vị trí cân bằng.', 'SGK Hóa học 10 – Kết nối tri thức (Tốc độ phản ứng)'),
  ('che-e2', 'chemistry', 'expert', 'mcq', 'Với phản ứng tỏa nhiệt thuận nghịch (ΔrH°₂₉₈ < 0), khi TĂNG nhiệt độ thì cân bằng sẽ:', array['Chuyển dịch theo chiều thuận', 'Chuyển dịch theo chiều nghịch', 'Không bị chuyển dịch', 'Tạo thêm sản phẩm tỏa nhiệt']::text[], 1, 'Theo nguyên lí chuyển dịch cân bằng Le Chatelier, tăng nhiệt độ làm cân bằng dịch chuyển theo chiều thu nhiệt (chiều nghịch).', 'SGK Hóa học 11 – Kết nối tri thức (Cân bằng hóa học)'),
  ('che-e3', 'chemistry', 'expert', 'mcq', 'Thủy phân hoàn toàn ester CH₃COOC₂H₅ trong dung dịch NaOH đun nóng thu được muối nào?', array['HCOONa', 'CH₃COONa', 'C₂H₅COONa', 'CH₃ONa']::text[], 1, 'CH₃COOC₂H₅ + NaOH → CH₃COONa + C₂H₅OH (phản ứng xà phòng hóa).', 'SGK Hóa học 12 – Kết nối tri thức (Ester – Lipid)'),
  ('che-e4', 'chemistry', 'expert', 'tf', 'Trong cùng một chu kì của bảng tuần hoàn (từ trái sang phải), độ âm điện nhìn chung có xu hướng giảm.', array['Đúng', 'Sai']::text[], 1, 'Từ trái sang phải trong một chu kì, điện tích hạt nhân tăng và bán kính nguyên tử giảm nên độ âm điện nhìn chung TĂNG.', 'SGK Hóa học 10 – Kết nối tri thức (Xu hướng biến đổi tính chất)'),
  ('bio-b1', 'biology', 'beginner', 'mcq', 'Đơn vị cấu tạo và chức năng cơ bản nhất của mọi cơ thể sống là gì?', array['Mô', 'Cơ quan', 'Tế bào', 'Hệ cơ quan']::text[], 2, 'Mọi sinh vật đều được cấu tạo từ tế bào; tế bào thực hiện các hoạt động sống cơ bản.', 'SGK Khoa học tự nhiên 6 – Kết nối tri thức (Tế bào)'),
  ('bio-b2', 'biology', 'beginner', 'mcq', 'Bào quan nào ở thực vật trực tiếp thực hiện quá trình quang hợp?', array['Ti thể', 'Lục lạp', 'Không bào', 'Ribosome']::text[], 1, 'Lục lạp chứa sắc tố diệp lục hấp thụ ánh sáng để chuyển hóa CO₂ và H₂O thành chất hữu cơ và O₂.', 'SGK Khoa học tự nhiên 6 – Kết nối tri thức'),
  ('bio-b3', 'biology', 'beginner', 'mcq', 'Hệ tuần hoàn ở người do cơ quan nào bơm máu đi khắp cơ thể?', array['Phổi', 'Gan', 'Tim', 'Thận']::text[], 2, 'Tim co bóp tạo áp lực đẩy máu tuần hoàn qua hệ mạch tới các cơ quan và mô.', 'SGK Khoa học tự nhiên 8 – Kết nối tri thức (Hệ tuần hoàn)'),
  ('bio-b4', 'biology', 'beginner', 'tf', 'Thực vật hô hấp cả vào ban ngày lẫn ban đêm.', array['Đúng', 'Sai']::text[], 0, 'Hô hấp tế bào diễn ra liên tục suốt ngày đêm để cung cấp năng lượng ATP cho tế bào sống.', 'SGK Khoa học tự nhiên 7 – Kết nối tri thức (Hô hấp tế bào)'),
  ('bio-i1', 'biology', 'intermediate', 'mcq', 'Bào quan nào được ví là ''nhà máy năng lượng'' vì tổng hợp phần lớn ATP cho tế bào nhân thực?', array['Ti thể', 'Bộ máy Golgi', 'Lysosome', 'Nhân con']::text[], 0, 'Ti thể thực hiện hô hấp hiếu khí, chuyển hóa năng lượng trong chất hữu cơ thành ATP.', 'SGK Sinh học 10 – Kết nối tri thức (Tế bào nhân thực)'),
  ('bio-i2', 'biology', 'intermediate', 'mcq', 'Trong phân tử DNA, bốn loại nucleotide gồm A, T, G và:', array['U', 'C', 'P', 'N']::text[], 1, 'DNA gồm 4 loại đơn phân là Adenine (A), Thymine (T), Guanine (G) và Cytosine (C). Uracil (U) chỉ có ở RNA.', 'SGK Sinh học 12 – Kết nối tri thức (DNA)'),
  ('bio-i3', 'biology', 'intermediate', 'mcq', 'Kết thúc quá trình nguyên phân từ 1 tế bào mẹ lưỡng bội (2n) tạo ra:', array['2 tế bào con có bộ NST n', '2 tế bào con có bộ NST 2n', '4 tế bào con có bộ NST n', '4 tế bào con có bộ NST 2n']::text[], 1, 'Nguyên phân bảo toàn bộ nhiễm sắc thể: 1 tế bào (2n) → 2 tế bào con giống hệt nhau (2n).', 'SGK Sinh học 10 – Kết nối tri thức (Chu kì tế bào và nguyên phân)'),
  ('bio-i4', 'biology', 'intermediate', 'tf', 'Máu của người có nhóm máu O mang cả hai loại kháng nguyên A và B trên hồng cầu.', array['Đúng', 'Sai']::text[], 1, 'Hồng cầu nhóm máu O KHÔNG có kháng nguyên A và B trên màng; người nhóm máu AB mới có cả hai kháng nguyên.', 'SGK Khoa học tự nhiên 8 – Kết nối tri thức (Nhóm máu)'),
  ('bio-a1', 'biology', 'advanced', 'mcq', 'Phép lai phân tích Aa × aa (trội hoàn toàn) cho tỉ lệ kiểu hình ở đời con là:', array['100% trội', '3 trội : 1 lặn', '1 trội : 1 lặn', '1 trội : 2 trung gian : 1 lặn']::text[], 2, 'Aa tạo 2 loại giao tử (1A : 1a), aa tạo 1 loại giao tử (a) ⇒ đời con: 1 Aa (trội) : 1 aa (lặn).', 'SGK Sinh học 12 / KHTN 9 (Quy luật Mendel)'),
  ('bio-a2', 'biology', 'advanced', 'mcq', 'Quá trình tổng hợp phân tử RNA dựa trên mạch khuôn của gene gọi là:', array['Nhân đôi DNA', 'Phiên mã', 'Dịch mã', 'Đột biến gene']::text[], 1, 'Phiên mã (transcription) là quá trình tổng hợp RNA từ mạch khuôn DNA nhờ enzyme RNA polymerase.', 'SGK Sinh học 12 – Kết nối tri thức (Phiên mã và dịch mã)'),
  ('bio-a3', 'biology', 'advanced', 'mcq', 'Bản chất hóa học của phần lớn enzyme trong tế bào là:', array['Lipid', 'Protein', 'Tinh bột', 'Khoáng chất']::text[], 1, 'Đa số enzyme là protein có chức năng xúc tác sinh học, làm giảm năng lượng hoạt hóa phản ứng.', 'SGK Sinh học 10 – Kết nối tri thức (Enzyme)'),
  ('bio-a4', 'biology', 'advanced', 'tf', 'Trong tế bào nhân thực, quá trình dịch mã diễn ra ở tế bào chất nhờ ribosome.', array['Đúng', 'Sai']::text[], 0, 'mRNA sau khi hoàn thiện đi ra tế bào chất và liên kết với ribosome để dịch mã tổng hợp chuỗi polypeptide.', 'SGK Sinh học 12 – Kết nối tri thức (Dịch mã)'),
  ('bio-e1', 'biology', 'expert', 'mcq', 'Một đoạn mạch khuôn DNA có trình tự 3''-ATG-5''. Đoạn mRNA phiên mã từ mạch đó là:', array['5''-UAC-3''', '3''-UAC-5''', '5''-TAC-3''', '5''-AUG-3''']::text[], 0, 'Theo nguyên tắc bổ sung A–U, T–A, G–C và ngược chiều mạch khuôn: 3''-ATG-5'' → 5''-UAC-3''.', 'SGK Sinh học 12 – Kết nối tri thức (Cơ chế phiên mã)'),
  ('bio-e2', 'biology', 'expert', 'mcq', 'Trong cân bằng di truyền Hardy–Weinberg, nếu tần số alen lặn q = 0,2 thì tỉ lệ kiểu gen dị hợp tử (2pq) là:', array['0,04', '0,16', '0,32', '0,64']::text[], 2, 'p = 1 − q = 0,8. Tỉ lệ dị hợp tử là 2pq = 2 × 0,8 × 0,2 = 0,32.', 'SGK Sinh học 12 – Di truyền quần thể'),
  ('bio-e3', 'biology', 'expert', 'mcq', 'Trong hô hấp hiếu khí hoàn toàn từ 1 phân tử glucose, giai đoạn tạo ra nhiều ATP nhất là:', array['Đường phân', 'Chu trình Krebs', 'Chuỗi truyền electron hô hấp', 'Lên men lactic']::text[], 2, 'Chuỗi truyền electron ở màng trong ti thể tạo khoảng 26–28 ATP (nhiều nhất so với đường phân và chu trình Krebs).', 'SGK Sinh học 10 – Kết nối tri thức (Hô hấp tế bào)'),
  ('bio-e4', 'biology', 'expert', 'tf', 'Mã di truyền có tính thoái hóa nghĩa là nhiều bộ ba khác nhau có thể cùng mã hóa cho một loại amino acid.', array['Đúng', 'Sai']::text[], 0, 'Có 61 bộ ba mã hóa cho khoảng 20 loại amino acid nên một amino acid thường được mã hóa bởi nhiều codon.', 'SGK Sinh học 12 – Kết nối tri thức (Mã di truyền)'),
  ('eng-b1', 'english', 'beginner', 'mcq', 'Chọn dạng động từ đúng: ''She ___ to school by bicycle every day.''', array['go', 'goes', 'going', 'went']::text[], 1, 'Thì hiện tại đơn với chủ ngữ ngôi thứ 3 số ít (''She'') cần thêm ''-es'' vào ''go'' → ''goes''.', 'English Grammar in Use – Unit 2 (Present simple)'),
  ('eng-b2', 'english', 'beginner', 'mcq', 'Từ nào sau đây trái nghĩa với ''ancient'' (cổ đại)?', array['old', 'modern', 'quiet', 'heavy']::text[], 1, '''Ancient'' nghĩa là cổ xưa; từ trái nghĩa là ''modern'' (hiện đại).', 'SGK Tiếng Anh 6–9 – Global Success (Vocabulary)'),
  ('eng-b3', 'english', 'beginner', 'mcq', 'Chọn giới từ đúng: ''The meeting starts ___ 8:00 a.m. Monday.''', array['in', 'on', 'at', 'by']::text[], 2, 'Dùng giới từ ''at'' trước mốc giờ cụ thể (''at 8:00 a.m.'').', 'English Grammar in Use – Unit 121 (At / On / In for time)'),
  ('eng-b4', 'english', 'beginner', 'tf', 'Câu ''He don''t like coffee.'' là đúng ngữ pháp tiếng Anh chuẩn.', array['Đúng', 'Sai']::text[], 1, 'Chủ ngữ ngôi thứ 3 số ít ''He'' phải dùng trợ động từ phủ định ''doesn''t'': ''He doesn''t like coffee.''', 'English Grammar in Use – Unit 2 (Present simple negatives)'),
  ('eng-i1', 'english', 'intermediate', 'mcq', 'Chọn đáp án đúng (câu điều kiện loại 1): ''If it ___ tomorrow, we will stay at home.''', array['rain', 'rains', 'rained', 'will rain']::text[], 1, 'Câu điều kiện loại 1 có cấu trúc: If + S + V(hiện tại đơn), S + will + V(nguyên thể).', 'English Grammar in Use – Unit 38 (First conditional)'),
  ('eng-i2', 'english', 'intermediate', 'mcq', 'Chọn từ hoàn thành câu: ''I have lived in Ha Noi ___ 2018.''', array['for', 'since', 'ago', 'during']::text[], 1, 'Trong thì hiện tại hoàn thành, dùng ''since'' trước mốc thời gian cụ thể (''since 2018''), ''for'' trước khoảng thời gian.', 'English Grammar in Use – Unit 12 (For and since)'),
  ('eng-i3', 'english', 'intermediate', 'mcq', 'Chuyển sang câu bị động: ''They built this bridge in 2020.''', array['This bridge is built in 2020.', 'This bridge was built in 2020.', 'This bridge has built in 2020.', 'This bridge built in 2020.']::text[], 1, 'Thì quá khứ đơn bị động: S + was/were + V3/ed (''was built'').', 'English Grammar in Use – Unit 42 (Passive voice)'),
  ('eng-i4', 'english', 'intermediate', 'tf', 'Cụm từ ''look forward to'' theo sau bởi danh từ hoặc động từ thêm ''-ing'' (V-ing).', array['Đúng', 'Sai']::text[], 0, '''To'' trong ''look forward to'' là giới từ nên đi với V-ing (ví dụ: ''I look forward to seeing you'').', 'English Grammar in Use – Unit 60 (Preposition + -ing)'),
  ('eng-a1', 'english', 'advanced', 'mcq', 'Câu điều kiện loại 2 đúng là: ''If I ___ you, I would revise the formulas carefully.''', array['am', 'was been', 'were', 'will be']::text[], 2, 'Câu điều kiện loại 2 diễn tả giả định không có thật ở hiện tại; theo ngữ pháp chuẩn dùng ''were'' cho mọi ngôi.', 'English Grammar in Use – Unit 39 (Second conditional)'),
  ('eng-a2', 'english', 'advanced', 'mcq', 'Chọn từ gần nghĩa nhất với ''ubiquitous'':', array['rare', 'everywhere', 'hidden', 'temporary']::text[], 1, '''Ubiquitous'' có nghĩa là có mặt ở khắp mọi nơi (present everywhere).', 'Oxford Advanced Learner''s Dictionary'),
  ('eng-a3', 'english', 'advanced', 'mcq', 'Chọn câu tường thuật đúng: She said, ''I am studying for the exam.''', array['She said she is studying for the exam.', 'She said she was studying for the exam.', 'She said she studied for the exam.', 'She said I was studying for the exam.']::text[], 1, 'Khi tường thuật ở quá khứ, lùi thì từ hiện tại tiếp diễn (''am studying'') sang quá khứ tiếp diễn (''was studying'').', 'English Grammar in Use – Unit 47 (Reported speech)'),
  ('eng-a4', 'english', 'advanced', 'tf', 'Trong mệnh đề quan hệ không xác định (có dấu phẩy), ta có thể dùng ''that'' thay cho ''which''.', array['Đúng', 'Sai']::text[], 1, 'Không được dùng ''that'' trong mệnh đề quan hệ không xác định; chỉ dùng ''which'', ''who'', ''whom'', ''whose''.', 'English Grammar in Use – Unit 95 (Non-defining relative clauses)'),
  ('eng-e1', 'english', 'expert', 'mcq', 'Chọn dạng đảo ngữ đúng: ''Never ___ such a clear explanation before.''', array['I heard', 'have I heard', 'I have heard', 'did I heard']::text[], 1, 'Trạng từ phủ định ''Never'' đứng đầu câu gây đảo ngữ: Never + trợ động từ + S + V (''have I heard'').', 'Cambridge Advanced Grammar in Use – Inversion'),
  ('eng-e2', 'english', 'expert', 'mcq', 'Chọn từ đồng nghĩa với ''mitigate'':', array['worsen', 'alleviate', 'ignore', 'duplicate']::text[], 1, '''Mitigate'' nghĩa là làm giảm nhẹ mức độ nghiêm trọng, đồng nghĩa với ''alleviate''.', 'Oxford Academic Word List / Dictionary'),
  ('eng-e3', 'english', 'expert', 'mcq', 'Chọn cấu trúc giả định đúng: ''It is essential that every student ___ on time.''', array['arrives', 'arrive', 'arrived', 'will arrive']::text[], 1, 'Sau cấu trúc ''It is essential that...'', thức giả định hiện tại (mandative subjunctive) dùng động từ nguyên thể không ''to'' (''arrive'').', 'Cambridge Grammar – Subjunctive mood'),
  ('eng-e4', 'english', 'expert', 'tf', 'Trong câu ''Hardly had she arrived when the bell rang.'', cấu trúc ''Hardly... when...'' là đúng chuẩn.', array['Đúng', 'Sai']::text[], 0, '''Hardly / Scarcely + had + S + V3 + when + S + V2'' là cấu trúc đảo ngữ diễn tả hai hành động nối tiếp nhau.', 'Cambridge Advanced Grammar in Use – Inversion'),
  ('lit-b1', 'literature', 'beginner', 'mcq', 'Tác phẩm ''Truyện Kiều'' (Đoạn trường tân thanh) là sáng tác của nhà thơ nào?', array['Nguyễn Trãi', 'Nguyễn Du', 'Hồ Xuân Hương', 'Nguyễn Đình Chiểu']::text[], 1, 'Đại thi hào Nguyễn Du (1765–1820) sáng tác ''Truyện Kiều'' bằng chữ Nôm, gồm 3.254 câu thơ lục bát.', 'SGK Ngữ văn 9 – Kết nối tri thức'),
  ('lit-b2', 'literature', 'beginner', 'mcq', 'Truyện đồng thoại ''Dế Mèn phiêu lưu ký'' là tác phẩm nổi tiếng của nhà văn nào?', array['Tô Hoài', 'Nam Cao', 'Thạch Lam', 'Kim Lân']::text[], 0, 'Tô Hoài viết ''Dế Mèn phiêu lưu ký'' năm 1941, tác phẩm văn học thiếu nhi kinh điển Việt Nam.', 'SGK Ngữ văn 6 – Kết nối tri thức'),
  ('lit-b3', 'literature', 'beginner', 'mcq', 'Thể thơ lục bát gồm những câu thơ có số tiếng xen kẽ như thế nào?', array['5 tiếng và 7 tiếng', '6 tiếng và 8 tiếng', '7 tiếng và 7 tiếng', '4 tiếng và 6 tiếng']::text[], 1, 'Thể thơ dân tộc lục bát gồm một câu 6 tiếng (lục) xen một câu 8 tiếng (bát) lặp lại.', 'SGK Ngữ văn 6 – Kết nối tri thức (Thơ lục bát)'),
  ('lit-b4', 'literature', 'beginner', 'tf', 'Nhân vật Lão Hạc trong truyện ngắn cùng tên là sáng tác của nhà văn Nam Cao.', array['Đúng', 'Sai']::text[], 0, 'Truyện ngắn ''Lão Hạc'' của Nam Cao (đăng báo năm 1943) khắc họa số phận người nông dân nghèo giàu lòng tự trọng.', 'SGK Ngữ văn 8 – Kết nối tri thức'),
  ('lit-i1', 'literature', 'intermediate', 'mcq', 'Trong câu thơ ''Mặt trời của bắp thì nằm trên đồi / Mặt trời của mẹ, em nằm trên lưng'', tác giả sử dụng biện pháp tu từ nào?', array['Hoán dụ', 'Ẩn dụ', 'Đảo ngữ', 'Chơi chữ']::text[], 1, '''Mặt trời của mẹ'' ẩn dụ cho người con — nguồn sống, niềm hy vọng ấm áp của người mẹ.', 'SGK Ngữ văn 6–9 (Biện pháp tu từ ẩn dụ)'),
  ('lit-i2', 'literature', 'intermediate', 'mcq', 'Bài thơ ''Sóng'' được nhà thơ Xuân Quỳnh sáng tác năm nào và trong chuyến đi tới vùng biển nào?', array['1967, tại biển Diêm Điền (Thái Bình)', '1958, tại Vũng Tàu', '1975, tại Nha Trang', '1962, tại Hạ Long']::text[], 0, 'Xuân Quỳnh sáng tác bài thơ ''Sóng'' cuối năm 1967 trong chuyến đi thực tế tại vùng biển Diêm Điền, Thái Bình.', 'SGK Ngữ văn 12 (Tác phẩm ''Sóng'')'),
  ('lit-i3', 'literature', 'intermediate', 'mcq', 'Tác phẩm nào được xem là ''bản tuyên ngôn độc lập thứ hai'' của dân tộc Việt Nam do Nguyễn Trãi soạn thảo?', array['Nam quốc sơn hà', 'Bình Ngô đại cáo', 'Hịch tướng sĩ', 'Văn tế nghĩa sĩ Cần Giuộc']::text[], 1, '''Bình Ngô đại cáo'' (1428) do Nguyễn Trãi thừa lệnh Lê Lợi viết sau khi đại thắng quân Minh.', 'SGK Ngữ văn 10 – Kết nối tri thức'),
  ('lit-i4', 'literature', 'intermediate', 'tf', 'Tác phẩm ''Vợ nhặt'' của nhà văn Kim Lân lấy bối cảnh nạn đói năm 1945.', array['Đúng', 'Sai']::text[], 0, '''Vợ nhặt'' in trong tập ''Con chó xấu xí'', phản ánh nạn đói khủng khiếp năm Ất Dậu 1945 và khát vọng sống.', 'SGK Ngữ văn 12 – Kết nối tri thức'),
  ('lit-a1', 'literature', 'advanced', 'mcq', 'Bài thơ ''Tây Tiến'' của Quang Dũng thuộc giai đoạn văn học nào?', array['Văn học trung đại', 'Phong trào Thơ mới (1932–1945)', 'Kháng chiến chống Pháp (1945–1954)', 'Sau năm 1975']::text[], 2, 'Quang Dũng sáng tác ''Tây Tiến'' cuối năm 1948 tại Phù Lưu Chanh, ghi nhớ binh đoàn Tây Tiến thời kháng chiến chống Pháp.', 'SGK Ngữ văn 12 – Kết nối tri thức'),
  ('lit-a2', 'literature', 'advanced', 'mcq', 'Câu thơ ''Đầu súng trăng treo'' xuất hiện trong bài thơ nào?', array['Đồng chí (Chính Hữu)', 'Bài thơ về tiểu đội xe không kính', 'Việt Bắc (Tố Hữu)', 'Bếp lửa (Bằng Việt)']::text[], 0, 'Hình ảnh kết bài thơ ''Đồng chí'' (1948) của Chính Hữu kết hợp giữa hiện thực (súng) và lãng mạn (trăng).', 'SGK Ngữ văn 9 (Bài thơ ''Đồng chí'')'),
  ('lit-a3', 'literature', 'advanced', 'mcq', 'Trong văn bản ''Hịch tướng sĩ'', tác giả Trần Quốc Tuấn viết tác phẩm nhằm mục đích gì?', array['Tuyên bố thắng lợi hoàn toàn', 'Khích lệ tinh thần tướng sĩ trước kháng chiến chống Nguyên – Mông', 'Kêu gọi mở rộng giao thương', 'Kể về cuộc sống thường nhật']::text[], 1, 'Trần Quốc Tuấn soạn ''Hịch tướng sĩ'' (khoảng trước cuộc kháng chiến chống Mông – Nguyên lần thứ hai năm 1285) để khích lệ lòng yêu nước và tinh thần luyện binh.', 'SGK Ngữ văn 8 – Kết nối tri thức'),
  ('lit-a4', 'literature', 'advanced', 'tf', 'Hoán dụ là gọi tên sự vật, hiện tượng này bằng tên sự vật, hiện tượng khác dựa trên quan hệ tương đồng.', array['Đúng', 'Sai']::text[], 1, 'Dựa trên quan hệ tương đồng là ẨN DỤ. Hoán dụ dựa trên quan hệ GẦN GŨI (tương cận).', 'SGK Ngữ văn THCS – Biện pháp tu từ'),
  ('lit-e1', 'literature', 'expert', 'mcq', 'Nhân vật Ngô Tử Văn trong ''Chuyện chức phán sự đền Tản Viên'' (Nguyễn Dữ) đại diện cho phẩm chất nào?', array['Sự khôn ngoan vụ lợi', 'Khí phách khẳng khái, cương trực, dũng cảm trừ tà', 'Lối sống ẩn dật xa đời', 'Sự nhẫn nhịn trước bất công']::text[], 1, 'Tác phẩm trích từ ''Truyền kỳ mạn lục'' ca ngợi bản lĩnh chính trực, dám đứng lên chống lại cái ác của kẻ sĩ.', 'SGK Ngữ văn 10 (Truyền kỳ mạn lục)'),
  ('lit-e2', 'literature', 'expert', 'mcq', 'Thơ trữ tình hiện đại ''Đây thôn Vĩ Dạ'' là sáng tác của nhà thơ nào?', array['Xuân Diệu', 'Huy Cận', 'Hàn Mặc Tử', 'Chế Lan Viên']::text[], 2, 'Hàn Mặc Tử sáng tác ''Đây thôn Vĩ Dạ'' năm 1938, tiêu biểu cho phong trào Thơ mới.', 'SGK Ngữ văn 11 – Kết nối tri thức'),
  ('lit-e3', 'literature', 'expert', 'mcq', 'Tập ''Nhật ký trong tù'' của Hồ Chí Minh được viết bằng chữ gì?', array['Chữ Quốc ngữ', 'Chữ Nôm', 'Chữ Hán', 'Chữ Pháp']::text[], 2, '''Ngục trung nhật ký'' gồm 133 bài thơ (phần lớn thơ Đường luật) được Hồ Chí Minh viết bằng chữ Hán trong giai đoạn 1942–1943.', 'SGK Ngữ văn 11–12'),
  ('lit-e4', 'literature', 'expert', 'tf', 'Trong kịch cổ điển phương Tây, ''quy tắc tam duy nhất'' gồm: duy nhất thời gian, duy nhất không gian và duy nhất hành động.', array['Đúng', 'Sai']::text[], 0, 'Tam duy nhất là quy chuẩn nổi tiếng của kịch cổ điển Pháp thế kỉ XVII (một hành động chính, một địa điểm, trong vòng 24 giờ).', 'Lý luận văn học phổ thông & Đại học'),
  ('his-b1', 'history', 'beginner', 'mcq', 'Ngô Quyền đánh bại quân Nam Hán trên sông Bạch Đằng vào năm nào?', array['938', '981', '1077', '1288']::text[], 0, 'Chiến thắng Bạch Đằng năm 938 chấm dứt hơn 1.000 năm Bắc thuộc, mở ra thời kỳ độc lập lâu dài của Việt Nam.', 'SGK Lịch sử và Địa lí 7 – Kết nối tri thức'),
  ('his-b2', 'history', 'beginner', 'mcq', 'Vua Lý Thái Tổ ban ''Chiếu dời đô'' chuyển kinh đô từ Hoa Lư ra Đại La (đổi tên là Thăng Long) vào năm:', array['968', '1010', '1054', '1225']::text[], 1, 'Năm 1010, Lý Công Uẩn (Lý Thái Tổ) ban Chiếu dời đô ra Đại La và đổi tên thành Thăng Long.', 'SGK Lịch sử và Địa lí 7 – Kết nối tri thức'),
  ('his-b3', 'history', 'beginner', 'mcq', 'Chủ tịch Hồ Chí Minh đọc bản ''Tuyên ngôn Độc lập'' tại Quảng trường Ba Đình ngày:', array['19/8/1945', '2/9/1945', '7/5/1954', '30/4/1975']::text[], 1, 'Ngày 2/9/1945, Chủ tịch Hồ Chí Minh đọc Tuyên ngôn Độc lập, khai sinh nước Việt Nam Dân chủ Cộng hòa.', 'SGK Lịch sử 12 – Kết nối tri thức'),
  ('his-b4', 'history', 'beginner', 'tf', 'Chiến thắng Điện Biên Phủ diễn ra và kết thúc thắng lợi vào ngày 7/5/1954.', array['Đúng', 'Sai']::text[], 0, 'Sau 56 ngày đêm chiến đấu, chiều 7/5/1954 lá cờ Quyết chiến quyết thắng tung bay trên nóc hầm tướng De Castries.', 'SGK Lịch sử 12 – Kết nối tri thức'),
  ('his-i1', 'history', 'intermediate', 'mcq', 'Văn Miếu – Quốc Tử Giám (trường đại học đầu tiên của Việt Nam) được khởi lập dưới triều đại nào?', array['Triều Lý', 'Triều Trần', 'Triều Hồ', 'Triều Nguyễn']::text[], 0, 'Văn Miếu xây năm 1070 thời Lý Thánh Tông; Quốc Tử Giám lập năm 1076 thời Lý Nhân Tông.', 'SGK Lịch sử và Địa lí 7 – Kết nối tri thức'),
  ('his-i2', 'history', 'intermediate', 'mcq', 'Cách mạng công nghiệp lần thứ nhất (nửa sau thế kỉ XVIII) khởi nguồn từ quốc gia nào?', array['Pháp', 'Đức', 'Anh', 'Hoa Kỳ']::text[], 2, 'Cách mạng công nghiệp lần thứ nhất bắt đầu ở Anh với sự ra đời của máy móc trong ngành dệt và động cơ hơi nước của James Watt.', 'SGK Lịch sử 10 – Kết nối tri thức'),
  ('his-i3', 'history', 'intermediate', 'mcq', 'Tổ chức Liên hợp quốc (UN) được chính thức thành lập vào năm nào?', array['1919', '1945', '1949', '1967']::text[], 1, 'Hiến chương Liên hợp quốc có hiệu lực ngày 24/10/1945 sau Chiến tranh thế giới thứ hai.', 'SGK Lịch sử 12 – Kết nối tri thức'),
  ('his-i4', 'history', 'intermediate', 'tf', 'Chiến tranh thế giới thứ nhất diễn ra trong khoảng thời gian 1914–1918.', array['Đúng', 'Sai']::text[], 0, 'Thế chiến I bùng nổ tháng 7/1914 và kết thúc ngày 11/11/1918.', 'SGK Lịch sử và Địa lí 8 – Kết nối tri thức'),
  ('his-a1', 'history', 'advanced', 'mcq', 'Cuộc chiến đấu ở chiến tuyến sông Như Nguyệt (1077) do ai trực tiếp chỉ huy?', array['Trần Hưng Đạo', 'Lý Thường Kiệt', 'Lê Lợi', 'Nguyễn Huệ']::text[], 1, 'Lý Thường Kiệt chỉ huy phòng tuyến sông Như Nguyệt đánh bại quân Tống xâm lược năm 1077.', 'SGK Lịch sử 7 – Kết nối tri thức'),
  ('his-a2', 'history', 'advanced', 'mcq', 'Hội nghị thành lập Đảng Cộng sản Việt Nam đầu năm 1930 do Nguyễn Ái Quốc chủ trì diễn ra tại:', array['Quảng Châu (Trung Quốc)', 'Cửu Long (Hương Cảng, Trung Quốc)', 'Pác Bó (Cao Bằng)', 'Tân Trào (Tuyên Quang)']::text[], 1, 'Hội nghị diễn ra từ ngày 6/1 đến 7/2/1930 tại bán đảo Cửu Long (Hương Cảng, Trung Quốc).', 'SGK Lịch sử 12 – Kết nối tri thức'),
  ('his-a3', 'history', 'advanced', 'mcq', 'Hiệp hội các quốc gia Đông Nam Á (ASEAN) được thành lập tại Bangkok ngày 8/8/1967 với mấy nước sáng lập?', array['4 nước', '5 nước', '6 nước', '10 nước']::text[], 1, '5 nước sáng lập ASEAN gồm: Indonesia, Malaysia, Philippines, Singapore và Thái Lan.', 'SGK Lịch sử 12 – Kết nối tri thức'),
  ('his-a4', 'history', 'advanced', 'tf', 'Việt Nam chính thức gia nhập ASEAN vào ngày 28/7/1995.', array['Đúng', 'Sai']::text[], 0, 'Việt Nam trở thành thành viên thứ 7 của ASEAN tại Hội nghị Ngoại trưởng ASEAN ở Brunei ngày 28/7/1995.', 'SGK Lịch sử 12 – Kết nối tri thức'),
  ('his-e1', 'history', 'expert', 'mcq', 'Công cuộc Đổi mới toàn diện ở Việt Nam được chính thức đề ra tại Đại hội Đảng lần thứ mấy?', array['Đại hội IV (1976)', 'Đại hội V (1982)', 'Đại hội VI (1986)', 'Đại hội VII (1991)']::text[], 2, 'Đại hội đại biểu toàn quốc lần thứ VI của Đảng (12/1986) mở đầu đường lối Đổi mới đất nước.', 'SGK Lịch sử 12 – Kết nối tri thức'),
  ('his-e2', 'history', 'expert', 'mcq', 'Hiệp định Giơ-ne-vơ về chấm dứt chiến tranh, lập lại hòa bình ở Đông Dương được ký kết vào ngày:', array['7/5/1954', '21/7/1954', '27/1/1973', '30/4/1975']::text[], 1, 'Hiệp định Giơ-ne-vơ được ký ngày 21/7/1954 sau thắng lợi Điện Biên Phủ.', 'SGK Lịch sử 12 – Kết nối tri thức'),
  ('his-e3', 'history', 'expert', 'mcq', 'Phái đoàn quân sự Tây Sơn do Quang Trung lãnh đạo đại phá quân Thanh vào dịp nào?', array['Tết Kỷ Dậu (1789)', 'Mùa thu năm 1785', 'Năm 1771', 'Năm 1802']::text[], 0, 'Chiến thắng Ngọc Hồi – Đống Đa diễn ra vào mùng 5 Tết Kỷ Dậu (1789).', 'SGK Lịch sử và Địa lí 8 – Kết nối tri thức'),
  ('his-e4', 'history', 'expert', 'tf', 'Hiệp định Paris về chấm dứt chiến tranh, lập lại hòa bình ở Việt Nam được ký vào ngày 27/1/1973.', array['Đúng', 'Sai']::text[], 0, 'Hiệp định Paris ngày 27/1/1973 buộc Hoa Kỳ rút toàn bộ quân viễn chinh khỏi miền Nam Việt Nam.', 'SGK Lịch sử 12 – Kết nối tri thức'),
  ('geo-b1', 'geography', 'beginner', 'mcq', 'Châu lục nào có diện tích lớn nhất trên Trái Đất?', array['Châu Phi', 'Châu Mỹ', 'Châu Á', 'Châu Âu']::text[], 2, 'Châu Á có diện tích khoảng 44,4 triệu km², là châu lục rộng lớn nhất thế giới.', 'SGK Lịch sử và Địa lí 7 – Kết nối tri thức'),
  ('geo-b2', 'geography', 'beginner', 'mcq', 'Việt Nam nằm ở khu vực nào của châu Á?', array['Đông Bắc Á', 'Đông Nam Á', 'Nam Á', 'Tây Á']::text[], 1, 'Việt Nam nằm ở phía đông bán đảo Đông Dương, thuộc khu vực Đông Nam Á.', 'SGK Lịch sử và Địa lí 8 – Kết nối tri thức'),
  ('geo-b3', 'geography', 'beginner', 'mcq', 'Đỉnh núi cao nhất Việt Nam (và Đông Dương) là:', array['Ngọc Linh', 'Fansipan', 'Bạch Mã', 'Langbiang']::text[], 1, 'Đỉnh Fansipan (dãy Hoàng Liên Sơn, tỉnh Lào Cai) cao 3.143 m, được gọi là ''Nóc nhà Đông Dương''.', 'SGK Lịch sử và Địa lí 8 – Kết nối tri thức'),
  ('geo-b4', 'geography', 'beginner', 'tf', 'Đường xích đạo có vĩ độ là 0°.', array['Đúng', 'Sai']::text[], 0, 'Xích đạo chia Trái Đất thành bán cầu Bắc và bán cầu Nam, được quy ước có vĩ độ 0°.', 'SGK Lịch sử và Địa lí 6 – Kết nối tri thức'),
  ('geo-i1', 'geography', 'intermediate', 'mcq', 'Hai đồng bằng châu thổ lớn nhất của Việt Nam là:', array['Sông Hồng và Sông Cửu Long', 'Sông Mã và Sông Cả', 'Sông Hồng và Sông Thu Bồn', 'Sông Đà và Sông Đồng Nai']::text[], 0, 'Đồng bằng sông Hồng (phía Bắc) và Đồng bằng sông Cửu Long (phía Nam) là hai vựa lúa lớn nhất cả nước.', 'SGK Địa lí 12 – Kết nối tri thức'),
  ('geo-i2', 'geography', 'intermediate', 'mcq', 'Nguyên nhân chính sinh ra hiện tượng ngày và đêm luân phiên trên Trái Đất là:', array['Trái Đất quay quanh Mặt Trời', 'Trái Đất tự quay quanh trục', 'Mặt Trăng quay quanh Trái Đất', 'Gió mậu dịch hoạt động']::text[], 1, 'Do Trái Đất có dạng hình cầu và tự quay quanh trục (khoảng 24 giờ/vòng) nên mọi nơi lần lượt được Mặt Trời chiếu sáng.', 'SGK Địa lí 10 – Kết nối tri thức'),
  ('geo-i3', 'geography', 'intermediate', 'mcq', 'Con sông dài nhất Việt Nam (chỉ tính phần chảy qua lãnh thổ hoặc cả hệ thống Mekong) có tên hạ lưu qua nước ta là:', array['Sông Hồng', 'Sông Đà', 'Sông Mê Kông (sông Cửu Long)', 'Sông Mã']::text[], 2, 'Hệ thống sông Mê Kông dài ~4.350 km (dài nhất khu vực Đông Nam Á), chảy vào miền Nam nước ta gọi là sông Cửu Long.', 'SGK Địa lí 8 & 12 – Kết nối tri thức'),
  ('geo-i4', 'geography', 'intermediate', 'tf', 'Việt Nam có đường bờ biển dài khoảng 3.260 km từ Móng Cái đến Hà Tiên.', array['Đúng', 'Sai']::text[], 0, 'Đường bờ biển nước ta kéo dài khoảng 3.260 km với 28 tỉnh, thành phố giáp biển (trước các đợt sắp xếp hành chính mới).', 'SGK Địa lí 12 – Kết nối tri thức (Vị trí địa lí)'),
  ('geo-a1', 'geography', 'advanced', 'mcq', 'Việt Nam nằm ở múi giờ số mấy theo giờ quốc tế GMT/UTC?', array['UTC+5', 'UTC+6', 'UTC+7', 'UTC+8']::text[], 2, 'Lãnh thổ Việt Nam chủ yếu nằm trong múi giờ số 7 (UTC+7), tương ứng kinh tuyến trung tâm 105°Đ.', 'SGK Địa lí 10 – Kết nối tri thức'),
  ('geo-a2', 'geography', 'advanced', 'mcq', 'Đới khí hậu chính của Việt Nam là:', array['Ôn đới hải dương', 'Nhiệt đới ẩm gió mùa', 'Cận cực lục địa', 'Hoang mạc khô hạn']::text[], 1, 'Do nằm trong vùng nội chí tuyến Bắc bán cầu, giáp Biển Đông và chịu ảnh hưởng gió mùa nên khí hậu Việt Nam mang tính nhiệt đới ẩm gió mùa.', 'SGK Địa lí 12 – Kết nối tri thức'),
  ('geo-a3', 'geography', 'advanced', 'mcq', 'Loại đất chiếm diện tích lớn nhất ở vùng đồi núi nước ta là:', array['Đất phù sa ngọt', 'Đất feralit', 'Đất phèn', 'Đất mặn']::text[], 1, 'Quá trình feralit đặc trưng cho khí hậu nhiệt đới ẩm gió mùa tạo nên đất feralit (giàu oxit sắt, nhôm) phổ biến ở đồi núi.', 'SGK Địa lí 12 – Kết nối tri thức'),
  ('geo-a4', 'geography', 'advanced', 'tf', 'Vào ngày hạ chí ở Bắc bán cầu (21–22/6), tia nắng Mặt Trời chiếu vuông góc tại chí tuyến Nam.', array['Đúng', 'Sai']::text[], 1, 'Vào ngày hạ chí, Mặt Trời chiếu vuông góc tại chí tuyến Bắc (23°27''B), tạo ngày dài nhất ở Bắc bán cầu.', 'SGK Địa lí 10 – Kết nối tri thức (Hệ quả chuyển động quay quanh Mặt Trời)'),
  ('geo-e1', 'geography', 'expert', 'mcq', 'Thềm lục địa và Biển Đông nằm hoàn toàn trong vùng nội chí tuyến thuộc đại dương nào?', array['Ấn Độ Dương', 'Đại Tây Dương', 'Thái Bình Dương', 'Bắc Băng Dương']::text[], 2, 'Biển Đông là một biển nửa kín thuộc rìa phía tây của Thái Bình Dương.', 'SGK Địa lí 12 – Kết nối tri thức (Biển Đông)'),
  ('geo-e2', 'geography', 'expert', 'mcq', 'Khi kinh tuyến 105°Đ đang là 12 giờ trưa, thì tại kinh tuyến gốc 0° (London, GMT) đang là mấy giờ?', array['5 giờ sáng', '7 giờ sáng', '17 giờ chiều', '19 giờ tối']::text[], 0, '105° / 15° = 7 giờ. Kinh tuyến 0° ở phía Tây kinh tuyến 105°Đ nên chậm hơn 7 giờ: 12 − 7 = 5 giờ sáng.', 'SGK Địa lí 10 – Kết nối tri thức (Cách tính giờ)'),
  ('geo-e3', 'geography', 'expert', 'mcq', 'Khu vực Tây Nguyên nước ta nổi tiếng với loại đất màu mỡ đặc biệt thích hợp trồng cà phê và hồ tiêu là:', array['Đất phù sa ven biển', 'Đất badan (feralit trên đá bazan)', 'Đất cát pha', 'Đất xám bạc màu']::text[], 1, 'Đất đỏ badan giàu dinh dưỡng, tơi xốp, tầng phong hóa sâu rất phù hợp phát triển cây công nghiệp lâu năm.', 'SGK Địa lí 12 – Kết nối tri thức (Tây Nguyên)'),
  ('geo-e4', 'geography', 'expert', 'tf', 'Đường đổi ngày quốc tế đi gần với kinh tuyến 180°.', array['Đúng', 'Sai']::text[], 0, 'Đường đổi ngày quốc tế chạy chủ yếu dọc theo kinh tuyến 180° qua Thái Bình Dương (có uốn lượn để không cắt qua đất liền).', 'SGK Địa lí 10 – Kết nối tri thức'),
  ('inf-b1', 'informatics', 'beginner', 'mcq', 'Số thập phân 5 được biểu diễn trong hệ nhị phân (cơ số 2) là:', array['100', '101', '110', '111']::text[], 1, '5 = 1×2² + 0×2¹ + 1×2⁰ = (101)₂.', 'SGK Tin học 10 – Kết nối tri thức (Biểu diễn số nguyên)'),
  ('inf-b2', 'informatics', 'beginner', 'mcq', 'Một byte gồm bao nhiêu bit?', array['4 bit', '8 bit', '16 bit', '1024 bit']::text[], 1, '1 byte = 8 bit là đơn vị cơ bản để biểu diễn thông tin trong máy tính.', 'SGK Tin học 6 – Kết nối tri thức'),
  ('inf-b3', 'informatics', 'beginner', 'mcq', 'Trong máy tính, CPU là viết tắt của cụm từ tiếng Anh nào?', array['Central Processing Unit', 'Computer Power Utility', 'Control Program User', 'Central Protocol Unit']::text[], 0, 'CPU (Central Processing Unit) là bộ xử lý trung tâm, thực hiện các lệnh chương trình.', 'SGK Tin học 6 – Kết nối tri thức'),
  ('inf-b4', 'informatics', 'beginner', 'tf', 'Bộ nhớ RAM bị mất dữ liệu khi tắt nguồn điện máy tính.', array['Đúng', 'Sai']::text[], 0, 'RAM là bộ nhớ khả biến (volatile memory); dữ liệu lưu tạm thời và bị xóa khi ngắt điện.', 'SGK Tin học 6–10 – Kết nối tri thức'),
  ('inf-i1', 'informatics', 'intermediate', 'mcq', 'Giao thức mạng nào bảo mật dữ liệu truyền giữa trình duyệt và máy chủ web bằng mã hóa TLS?', array['HTTP', 'HTTPS', 'FTP', 'SMTP']::text[], 1, 'HTTPS (HTTP Secure) bổ sung lớp mã hóa TLS/SSL để bảo vệ tính bí mật và toàn vẹn khi truyền tải.', 'SGK Tin học 12 – Mạng máy tính & An toàn thông tin'),
  ('inf-i2', 'informatics', 'intermediate', 'mcq', 'Trong SQL, lệnh nào được dùng để truy xuất dữ liệu từ bảng?', array['INSERT', 'UPDATE', 'SELECT', 'DELETE']::text[], 2, 'SELECT là câu lệnh truy vấn (đọc) dữ liệu; INSERT thêm, UPDATE sửa, DELETE xóa bản ghi.', 'SGK Tin học 11 – Kết nối tri thức (Cơ sở dữ liệu & SQL)'),
  ('inf-i3', 'informatics', 'intermediate', 'mcq', 'Thuật toán tìm kiếm nhị phân (Binary Search) chỉ hoạt động đúng trên mảng như thế nào?', array['Mảng bất kỳ', 'Mảng đã được sắp xếp', 'Mảng chỉ có số dương', 'Mảng có số phần tử lẻ']::text[], 1, 'Tìm kiếm nhị phân liên tục chia đôi khoảng tìm kiếm nên yêu cầu dãy phần tử phải có thứ tự (tăng hoặc giảm).', 'SGK Tin học 10–11 – Kết nối tri thức (Thuật toán tìm kiếm)'),
  ('inf-i4', 'informatics', 'intermediate', 'tf', 'Cấu trúc dữ liệu ngăn xếp (Stack) hoạt động theo nguyên tắc FIFO (Vào trước – Ra trước).', array['Đúng', 'Sai']::text[], 1, 'Ngăn xếp (Stack) hoạt động theo LIFO (Vào sau – Ra trước). FIFO là nguyên tắc của hàng đợi (Queue).', 'SGK Tin học 11 – Định hướng KHMT (Cấu trúc dữ liệu)'),
  ('inf-a1', 'informatics', 'advanced', 'mcq', 'Độ phức tạp thời gian trường hợp xấu nhất của tìm kiếm nhị phân trên mảng n phần tử là:', array['O(1)', 'O(log n)', 'O(n)', 'O(n²)']::text[], 1, 'Mỗi bước loại bỏ một nửa số phần tử nên số bước tối đa tỉ lệ với log₂(n).', 'SGK Tin học 11 – Chuyên đề Khoa học máy tính'),
  ('inf-a2', 'informatics', 'advanced', 'mcq', 'Địa chỉ IPv4 được biểu diễn bằng bao nhiêu bit?', array['16 bit', '32 bit', '64 bit', '128 bit']::text[], 1, 'IPv4 dài 32 bit (4 octet × 8 bit). Địa chỉ IPv6 mới dài 128 bit.', 'SGK Tin học 12 – Kết nối tri thức (Giao thức mạng)'),
  ('inf-a3', 'informatics', 'advanced', 'mcq', 'Trong lập trình, kỹ thuật nào giúp tránh lỗ hổng SQL Injection khi nhận dữ liệu người dùng?', array['Nối chuỗi trực tiếp', 'Dùng truy vấn tham số hóa (Prepared Statement)', 'Ẩn ô nhập bằng CSS', 'Chỉ kiểm tra độ dài chuỗi ở giao diện']::text[], 1, 'Prepared Statement tách biệt mã lệnh SQL và dữ liệu tham số, ngăn kẻ tấn công chèn cú pháp SQL độc hại.', 'OWASP Top 10 – SQL Injection Prevention'),
  ('inf-a4', 'informatics', 'advanced', 'tf', 'Mật mã đối xứng (như AES) sử dụng cùng một khóa cho cả mã hóa và giải mã.', array['Đúng', 'Sai']::text[], 0, 'Khác với mật mã bất đối xứng (RSA dùng cặp khóa công khai/bí mật), AES dùng chung một khóa bí mật.', 'Giáo trình An toàn thông tin cơ bản'),
  ('inf-e1', 'informatics', 'expert', 'mcq', 'Trong SQL, để đảm bảo hai giao dịch cập nhật số dư/điểm không ghi đè lẫn nhau do chạy đồng thời, ta dùng:', array['ORDER BY', 'Khóa dòng / giao dịch (FOR UPDATE / transaction)', 'GROUP BY', 'DISTINCT']::text[], 1, 'Transaction kết hợp khóa dòng (SELECT ... FOR UPDATE) đảm bảo tính nguyên tử và cô lập khi có nhiều request song song.', 'Tài liệu PostgreSQL – Concurrency Control'),
  ('inf-e2', 'informatics', 'expert', 'mcq', 'Độ phức tạp thời gian trung bình và xấu nhất của thuật toán Merge Sort trên n phần tử là:', array['O(n) / O(n²)', 'O(n log n) / O(n log n)', 'O(n log n) / O(n²)', 'O(log n) / O(n)']::text[], 1, 'Merge Sort chia đôi mảng log n mức và trộn mỗi mức tốn O(n), nên luôn đạt O(n log n) kể cả trường hợp xấu nhất.', 'Introduction to Algorithms (CLRS) – Chapter 2'),
  ('inf-e3', 'informatics', 'expert', 'mcq', 'Trong HTML/JS, lỗ hổng XSS (Cross-Site Scripting) phát sinh phổ biến nhất khi:', array['Chèn dữ liệu chưa thoát (escape) vào innerHTML', 'Dùng textContent để hiển thị văn bản', 'Dùng JSON.stringify để tuần tự hóa', 'Dùng fetch với phương thức GET']::text[], 0, 'Gán chuỗi người dùng chưa được escape vào innerHTML có thể khiến trình duyệt thực thi mã JavaScript độc hại.', 'OWASP Top 10 – Cross-Site Scripting (XSS)'),
  ('inf-e4', 'informatics', 'expert', 'tf', 'Hàm băm mật khẩu (như Argon2, bcrypt) là hàm một chiều, không thể giải mã ngược trực tiếp về mật khẩu gốc.', array['Đúng', 'Sai']::text[], 0, 'Hàm băm mật khẩu là hàm một chiều kết hợp salt, chỉ cho phép kiểm tra khớp bằng cách băm lại giá trị nhập vào.', 'OWASP Password Storage Cheat Sheet')
on conflict (id) do update set
  subject = excluded.subject,
  difficulty = excluded.difficulty,
  q_type = excluded.q_type,
  prompt = excluded.prompt,
  options = excluded.options,
  correct_index = excluded.correct_index,
  explanation = excluded.explanation,
  source_ref = excluded.source_ref;
