import { beforeEach, describe, expect, it, vi } from "vitest";

const getClaims = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getClaims } }) }));

import { GET } from "../route";

const request = new Request("https://giftsaf.com/request-access");
const to = async () => new URL((await GET(request)).headers.get("location")!);

beforeEach(() => getClaims.mockReset());

describe("/request-access (AC-12)", () => {
  it("sends someone signed in to Give", async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "u1" } }, error: null });
    const url = await to();
    expect(url.origin).toBe("https://giftsaf.com");
    expect(url.pathname).toBe("/give");
  });

  it("sends a visitor to sign-up, returning to Give", async () => {
    getClaims.mockResolvedValue({ data: null, error: null });
    const url = await to();
    expect(url.origin).toBe("https://giftsaf.com");
    expect(url.pathname).toBe("/auth/sign-up");
    expect(url.searchParams.get("next")).toBe("/give");
  });

  it("treats a failed session check as signed out", async () => {
    getClaims.mockResolvedValue({ data: null, error: { message: "down" } });
    expect((await to()).pathname).toBe("/auth/sign-up");
  });
});
