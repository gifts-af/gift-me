-- A "life" fact category (planning decision 70, T110): the person's household and life
-- ("spouse, 3 kids, yellow Lab"), read from their own profile. Expand only: the check
-- constraint gains one value and nothing is removed, so code without "life" keeps working.
alter table concierge.profile_facts drop constraint profile_facts_category_check;
alter table concierge.profile_facts add constraint profile_facts_category_check
  check (category in ('interest', 'dislike', 'size', 'brand', 'owns', 'wants', 'style', 'avoid', 'constraint', 'loved', 'life'));
