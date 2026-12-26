-- A birthday saved after its date doesn't count that year (planning decision 73), and
-- reveals read when it was saved from updated_at. So a signed-in owner can't backdate
-- it (an insert or update that sets updated_at itself), and saving the same date again
-- keeps when it was set: only a changed date is a new save. The server's own writes
-- (the service role, tests) may still set it.

create function public.account_birthdays_stamp() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if current_user = 'authenticated' then
      new.updated_at := now();
    end if;
  elsif (new.month, new.day) is distinct from (old.month, old.day) then
    new.updated_at := now();
  elsif current_user = 'authenticated' then
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;

drop trigger account_birthdays_updated_at on public.account_birthdays;
create trigger account_birthdays_stamp before insert or update on public.account_birthdays
  for each row execute function public.account_birthdays_stamp();
