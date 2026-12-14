begin;

create table if not exists public.telegram_activity_state (
    user_id uuid primary key references auth.users(id) on delete cascade,
    last_visit_day date,
    first_practice_completed boolean not null default false
);

create table if not exists public.telegram_activity_outbox (
    id uuid primary key default gen_random_uuid(),
    kind text not null check (kind in ('first_practice', 'return_visit')),
    happened_at timestamptz not null,
    pending_recipients text[] not null default array['owner', 'kaleroya', 'deaplly']::text[]
);

alter table public.telegram_activity_state enable row level security;
alter table public.telegram_activity_outbox enable row level security;
revoke all on public.telegram_activity_state, public.telegram_activity_outbox from public, anon, authenticated;

lock table public.practice_runs in share row exclusive mode;
insert into public.telegram_activity_state (user_id, last_visit_day, first_practice_completed)
select user_id, max((coalesce(completed_at, started_at) at time zone 'Europe/Moscow')::date),
       bool_or(completed_at is not null)
from public.practice_runs
group by user_id
on conflict (user_id) do nothing;

create or replace function public.queue_first_practice_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    insert into public.telegram_activity_state (user_id, first_practice_completed)
    values (new.user_id, true)
    on conflict (user_id) do update set first_practice_completed = true
        where not telegram_activity_state.first_practice_completed;
    if found then
        insert into public.telegram_activity_outbox (kind, happened_at)
        values ('first_practice', new.completed_at);
    end if;
    return new;
end;
$$;

revoke all on function public.queue_first_practice_notification() from public, anon, authenticated;
drop trigger if exists queue_first_practice_notification on public.practice_runs;
create trigger queue_first_practice_notification
after update of completed_at on public.practice_runs
for each row when (old.completed_at is null and new.completed_at is not null)
execute function public.queue_first_practice_notification();

create or replace function public.record_telegram_activity_visit()
returns void language plpgsql security definer set search_path = '' as $$
declare
    owner_id uuid := auth.uid();
    visit_time timestamptz := clock_timestamp();
    visit_day date := (visit_time at time zone 'Europe/Moscow')::date;
    previous_day date;
begin
    if not public.has_practice_profile() then
        raise exception 'A registered profile is required' using errcode = '42501';
    end if;
    insert into public.telegram_activity_state (user_id) values (owner_id) on conflict do nothing;
    select last_visit_day into previous_day from public.telegram_activity_state
    where user_id = owner_id for update;
    if previous_day >= visit_day then return; end if;
    update public.telegram_activity_state set last_visit_day = visit_day where user_id = owner_id;
    if previous_day is not null then
        insert into public.telegram_activity_outbox (kind, happened_at)
        values ('return_visit', visit_time);
    end if;
end;
$$;

revoke all on function public.record_telegram_activity_visit() from public, anon, authenticated;
grant execute on function public.record_telegram_activity_visit() to authenticated;

create or replace function public.telegram_activity_worker(
    worker_key text, event_id uuid default null, recipient text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
    if worker_key is null or not exists (
        select 1 from public.telegram_reminder_credentials
        where key_hash = encode(sha256(convert_to(worker_key, 'UTF8')), 'hex')
    ) then
        raise exception 'Invalid worker credential' using errcode = '42501';
    end if;

    if event_id is not null then
        if recipient is null or recipient not in ('owner', 'kaleroya', 'deaplly') then
            raise exception 'Invalid recipient' using errcode = '22023';
        end if;
        update public.telegram_activity_outbox
        set pending_recipients = array_remove(pending_recipients, recipient)
        where id = event_id and recipient = any(pending_recipients);
        delete from public.telegram_activity_outbox where id = event_id and cardinality(pending_recipients) = 0;
        return null;
    end if;

    delete from public.telegram_activity_outbox where happened_at < clock_timestamp() - interval '2 days';
    return (select coalesce(jsonb_agg(to_jsonb(job)), '[]'::jsonb) from (
        select id, kind, happened_at, pending_recipients
        from public.telegram_activity_outbox
        order by happened_at, id limit 20
    ) job);
end;
$$;

revoke all on function public.telegram_activity_worker(text, uuid, text) from public, anon, authenticated;
grant execute on function public.telegram_activity_worker(text, uuid, text) to anon;

commit;
