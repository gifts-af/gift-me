-- Where a card visit started, so Stripe's page can send the buyer back there: Give, Settings, a
-- person's page or their Gift ideas, as well as a gift (a round, as before). The target is one of
-- a fixed set of our own pages plus, for a person, that person's id, checked against the buyer's
-- own people when the visit starts. Nothing the buyer types becomes a URL: finishCardSession
-- builds the path from these columns.
--
-- Expand-only (E7): two nullable columns and a new function, start_card_visit, which takes the
-- target. start_card_session keeps its signature and stays for a rollback; a visit it writes has
-- no return_kind and goes back as before (its round, else Settings).

alter table concierge.card_sessions
  add column if not exists return_kind text check (return_kind in ('give', 'settings', 'person', 'ideas')),
  add column if not exists return_person_id uuid references public.people (id) on delete set null;

comment on column concierge.card_sessions.return_kind is
  'Where the buyer goes back to when the visit didn''t start from a gift: give, settings, person or ideas (with return_person_id). Null for a gift''s visit (round_id).';
comment on column concierge.card_sessions.return_person_id is
  'The person whose page or Gift ideas the visit started from; checked to be the buyer''s own when the visit started.';

create index if not exists card_sessions_return_person_id on concierge.card_sessions (return_person_id) where return_person_id is not null;

-- ─── start_card_visit ────────────────────────────────────────────────────────
-- start_card_session plus the return target. 'not_yours' when the target is malformed (a person
-- kind without a person, a person with another kind, or a target as well as a round) or the
-- person isn't the buyer's own, undeleted one; then nothing is written. Otherwise whatever
-- start_card_session answers ('ok', 'not_yours', 'other_customer'), in the same transaction.
create or replace function concierge.start_card_visit(p_user_id uuid, p_session_id text, p_customer text,
                                                      p_return_kind text, p_return_person_id uuid,
                                                      p_round_id uuid, p_idea_ids uuid[], p_failed_order_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result text;
begin
  if p_return_kind is not null and p_return_kind not in ('give', 'settings', 'person', 'ideas') then
    return 'not_yours';
  end if;
  -- One target: a gift's visit has its round, any other its kind.
  if p_return_kind is not null and p_round_id is not null then
    return 'not_yours';
  end if;
  if coalesce(p_return_kind in ('person', 'ideas'), false) is distinct from (p_return_person_id is not null) then
    return 'not_yours';
  end if;
  if p_return_person_id is not null
     and not exists (select 1 from public.people
                      where id = p_return_person_id and user_id = p_user_id and deleted_at is null) then
    return 'not_yours';
  end if;

  v_result := concierge.start_card_session(p_user_id, p_session_id, p_customer, p_round_id, p_idea_ids, p_failed_order_id);
  if v_result = 'ok' then
    update concierge.card_sessions
       set return_kind = p_return_kind, return_person_id = p_return_person_id
     where stripe_session_id = p_session_id and user_id = p_user_id;
  end if;
  return v_result;
end;
$$;

revoke all on function concierge.start_card_visit(uuid, text, text, text, uuid, uuid, uuid[], uuid) from public, anon, authenticated;
grant execute on function concierge.start_card_visit(uuid, text, text, text, uuid, uuid, uuid[], uuid) to service_role;
