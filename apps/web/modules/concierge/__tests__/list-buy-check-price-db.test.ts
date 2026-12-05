// The Buy sheet's price check keeps the price it showed, and its "never more than" can be
// re-saved for another ship-to, through the API the app calls (real local database, E5).
// The first test calls the check functions exactly as the app deployed before this change
// does (the same names and named arguments), so that app keeps working on the new schema (E7).
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";

const stack = await localStack({ api: true });
const SWITCHES = ["list_buy_enabled", "direct_buy_enabled"];

describe.skipIf(!stack)("the Buy sheet's check price (real local database)", () => {
  const s = stack?.supabase;
  const admin = s ? createClient<Database>(s.url, s.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
  const c = () => admin!.schema("concierge");
  let pg: Client;
  let was: { key: string; value: string }[];
  const users: string[] = [];
  let buyer: string;
  let other: string;
  let itemId: string;
  let otherItemId: string;

  async function newUser(): Promise<string> {
    const { data, error } = await admin!.auth.admin.createUser({ email: `list-buy-price-${randomUUID()}@example.test`, password: "local-only-password", email_confirm: true });
    if (error) throw error;
    users.push(data.user.id);
    return data.user.id;
  }
  const row = async (id: string) =>
    (await pg.query("select price_cents, shipping_cents, shown_max_cents, used_at from concierge.list_buy_checks where id = $1", [id])).rows[0];

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    was = (await pg.query("select key, value::text from concierge.app_settings where key = any($1)", [SWITCHES])).rows;
    for (const key of SWITCHES) await pg.query("update concierge.app_settings set value = '1'::jsonb where key = $1", [key]);
    buyer = await newUser();
    other = await newUser();
    const owner = await newUser();
    const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'Jordan''s list') returning id", [owner]);
    const items = await pg.query(
      `insert into lists.list_items (list_id, position, name, price_cents, product_url)
       values ($1, 0, 'Socks', 5000, 'https://www.amazon.com/dp/B0CHKPRICE'), ($1, 1, 'Hat', 5000, 'https://www.amazon.com/dp/B0CHKPRICF')
       returning id`,
      [list.rows[0].id],
    );
    [itemId, otherItemId] = items.rows.map((r) => r.id);
  });
  afterAll(async () => {
    for (const { key, value } of was) await pg.query("update concierge.app_settings set value = $1::jsonb where key = $2", [value, key]);
    for (const id of users) await admin!.auth.admin.deleteUser(id);
    await pg.end();
  });

  async function takeList(userId = buyer, listItemId = itemId): Promise<string> {
    const { data, error } = await c().rpc("take_list_buy_check", { p_user_id: userId, p_list_item_id: listItemId });
    if (error) throw error;
    return (data as { check_id: string }).check_id;
  }

  it("today's app takes, shows and uses list and direct checks as before, saving no price", async () => {
    // As main's checkGift / showView / buyGift call them.
    const listCheck = await takeList();
    const shown = await c().rpc("show_list_buy_check", {
      p_user_id: buyer,
      p_check_id: listCheck,
      p_shown_max_cents: 5800,
      p_retailer: "Amazon",
      p_retailer_product_id: "B0CHKPRICE",
      p_product_url: "https://www.amazon.com/dp/B0CHKPRICE",
    });
    expect(shown.error).toBeNull();
    const used = await c().rpc("use_list_buy_check", { p_user_id: buyer, p_list_item_id: itemId, p_check_id: listCheck });
    expect(used.error).toBeNull();
    expect(used.data).toBe(5800);
    expect(await row(listCheck)).toMatchObject({ price_cents: null, shipping_cents: null, shown_max_cents: 5800 });

    const sourceId = randomUUID();
    const taken = await c().rpc("take_direct_buy_check", { p_user_id: buyer, p_source: "saved", p_source_id: sourceId });
    expect(taken.error).toBeNull();
    const directCheck = (taken.data as { check_id: string }).check_id;
    expect(
      (
        await c().rpc("show_list_buy_check", {
          p_user_id: buyer,
          p_check_id: directCheck,
          p_shown_max_cents: 5800,
          p_retailer: "Amazon",
          p_retailer_product_id: "B0CHKPRICG",
          p_product_url: "https://www.amazon.com/dp/B0CHKPRICG",
        })
      ).error,
    ).toBeNull();
    const usedDirect = await c().rpc("use_direct_buy_check", { p_user_id: buyer, p_source: "saved", p_source_id: sourceId, p_check_id: directCheck });
    expect(usedDirect.error).toBeNull();
    expect(usedDirect.data).toBe(5800);
  });

  it("a check shown with its price can have its never more than re-saved, only by its buyer for its gift (AC-18)", async () => {
    const check = await takeList();
    const shown = await c().rpc("show_list_buy_check", {
      p_user_id: buyer,
      p_check_id: check,
      p_shown_max_cents: 5800,
      p_retailer: "Amazon",
      p_retailer_product_id: "B0CHKPRICE",
      p_product_url: "https://www.amazon.com/dp/B0CHKPRICE",
      p_price_cents: 5000,
      p_shipping_cents: 0,
    });
    expect(shown.error).toBeNull();
    expect(await row(check)).toMatchObject({ price_cents: 5000, shipping_cents: 0, shown_max_cents: 5800 });

    const reshow = (userId: string, source: string, sourceId: string, cents: number) =>
      c().rpc("reshow_list_buy_check", { p_user_id: userId, p_check_id: check, p_source: source, p_source_id: sourceId, p_shown_max_cents: cents });

    for (const refused of [await reshow(other, "list", itemId, 6200), await reshow(buyer, "list", otherItemId, 6200), await reshow(buyer, "saved", itemId, 6200)]) {
      expect(refused.error?.code).toBe("P0001");
      expect(refused.error?.message).toBe("reshow_list_buy_check: check");
    }
    expect((await row(check)).shown_max_cents).toBe(5800);

    expect((await reshow(buyer, "list", itemId, 6100)).error).toBeNull();
    expect((await row(check)).shown_max_cents).toBe(6100);

    // Buy now used it: the cap is fixed from here on.
    const used = await c().rpc("use_list_buy_check", { p_user_id: buyer, p_list_item_id: itemId, p_check_id: check });
    expect(used.data).toBe(6100);
    const late = await reshow(buyer, "list", itemId, 9900);
    expect(late.error?.message).toBe("reshow_list_buy_check: check");
    expect((await row(check)).shown_max_cents).toBe(6100);
  });
});
