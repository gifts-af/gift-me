-- More relationships (ALL-000, owner 2026-11-28): niece, nephew, grandson,
-- granddaughter, cousin, coworker, boss and teacher. Same function as
-- 20261123100300_relationship_check.sql with the longer list; only adds keys,
-- so no stored row needs a fix.

create or replace function public.is_relationship(p_value text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select p_value = any (array[
    'aunt',
    'best_friend',
    'boss',
    'boyfriend',
    'brother',
    'brother_in_law',
    'cousin',
    'coworker',
    'daughter',
    'daughter_in_law',
    'father',
    'father_in_law',
    'friend',
    'girlfriend',
    'granddaughter',
    'grandfather',
    'grandmother',
    'grandson',
    'husband',
    'mother',
    'mother_in_law',
    'nephew',
    'niece',
    'partner',
    'sister',
    'sister_in_law',
    'son',
    'son_in_law',
    'teacher',
    'uncle',
    'wife',
    'other'
  ]);
$$;
