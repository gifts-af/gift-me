import { afterEach, describe, expect, it, vi } from "vitest";
import { expandAmazonShortLink, type ShortLinkDeps } from "../short-link";

const FULL = "https://www.amazon.com/dp/B0FLDP8Y5W?psc=1&ref=cm_sw_r&social_share=x";
const ON = { enabled: true, timeoutMs: 3000 };

function redirect(location: string | null, status = 301) {
  const cancel = vi.fn(async () => {});
  const headers = new Headers(location === null ? {} : { location });
  const response = { status, headers, body: { cancel } } as unknown as Response;
  return { response, cancel };
}

function deps(answer: (url: string) => Promise<Response>) {
  const fetch = vi.fn(async (...args: [url: string, init: RequestInit]) => answer(args[0]));
  const log = vi.fn();
  const d: ShortLinkDeps = { fetch, log, now: () => 1000 };
  return { d, fetch, log };
}

const input = (url: unknown) => ({ url, userId: "user-1" });

describe("expandAmazonShortLink", () => {
  afterEach(() => vi.useRealTimers());

  it("AC-1: follows one a.co redirect to its amazon.com address, with a GET that doesn't follow redirects, and cancels the body", async () => {
    const { response, cancel } = redirect(FULL);
    const { d, fetch } = deps(async () => response);
    expect(await expandAmazonShortLink(input("https://a.co/d/04EK2Bw1"), ON, d)).toEqual({ ok: true, url: FULL });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe("https://a.co/d/04EK2Bw1");
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: "GET", redirect: "manual" });
    expect(cancel).toHaveBeenCalled();
  });

  it("AC-2: amzn.to works too, any case, and http is upgraded to https", async () => {
    const { response } = redirect(FULL);
    const { d, fetch } = deps(async () => response);
    expect(await expandAmazonShortLink(input("http://AMZN.TO/3xYz"), ON, d)).toEqual({ ok: true, url: FULL });
    expect(fetch.mock.calls[0][0]).toBe("https://amzn.to/3xYz");
  });

  it.each([
    "https://amzn.eu/d/x",
    "https://amzn.asia/d/x",
    "https://evil.com/d/x",
    "https://a.co.evil.com/d/x",
    "https://a.co./d/x",
    "https://www.amazon.com/dp/B0FLDP8Y5W",
    "ftp://a.co/d/x",
    "https://me:pw@a.co/d/x",
    "https://a.co:8443/d/x",
    "not a url",
    42,
  ])("AC-4: refuses %s without any request", async (url) => {
    const { d, fetch } = deps(async () => redirect(FULL).response);
    expect(await expandAmazonShortLink(input(url), ON, d)).toEqual({ ok: false, reason: "bad_url" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("AC-5: switched off, it makes no request", async () => {
    const { d, fetch } = deps(async () => redirect(FULL).response);
    expect(await expandAmazonShortLink(input("https://a.co/d/x"), { enabled: false, timeoutMs: 3000 }, d)).toEqual({
      ok: false,
      reason: "off",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([200, 404])("AC-3: an answer of %i with no redirect is not_redirect, body cancelled", async (status) => {
    const { response, cancel } = redirect(null, status);
    const { d } = deps(async () => response);
    expect(await expandAmazonShortLink(input("https://a.co/d/x"), ON, d)).toEqual({ ok: false, reason: "not_redirect" });
    expect(cancel).toHaveBeenCalled();
  });

  it.each([
    ["another site", "https://evil.com/dp/B0FLDP8Y5W"],
    ["another country's Amazon", "https://www.amazon.de/dp/B0FLDP8Y5W"],
    ["a look-alike host", "https://www.amazon.com.evil.com/dp/B0FLDP8Y5W"],
    ["another short link", "https://a.co/d/y"],
    ["another Amazon service", "https://sellercentral.amazon.com/dp/B0FLDP8Y5W"],
    ["plain http to another site", "http://evil.com/dp/B0FLDP8Y5W"],
    ["a relative address", "/d/elsewhere"],
    ["no address", null],
  ])("AC-3: a redirect to %s is not_amazon", async (_label, location) => {
    const { d } = deps(async () => redirect(location).response);
    expect(await expandAmazonShortLink(input("https://a.co/d/x"), ON, d)).toEqual({ ok: false, reason: "not_amazon" });
  });

  it("accepts amazon.com, www.amazon.com and smile.amazon.com", async () => {
    for (const location of ["https://amazon.com/dp/B0FLDP8Y5W", "https://www.amazon.com/dp/B0FLDP8Y5W", "https://smile.amazon.com/dp/B0FLDP8Y5W"]) {
      const { d } = deps(async () => redirect(location).response);
      expect(await expandAmazonShortLink(input("https://a.co/d/x"), ON, d)).toEqual({ ok: true, url: location });
    }
  });

  it("upgrades an http amazon.com answer to https, in case amzn.to (run by Bitly) answers with http", async () => {
    const { d } = deps(async () => redirect("http://www.amazon.com/dp/B0FLDP8Y5W?tag=x").response);
    expect(await expandAmazonShortLink(input("https://amzn.to/abc"), ON, d)).toEqual({
      ok: true,
      url: "https://www.amazon.com/dp/B0FLDP8Y5W?tag=x",
    });
  });

  it("AC-3: gives up with timeout when Amazon doesn't answer in time", async () => {
    vi.useFakeTimers();
    const { d } = deps(
      () =>
        new Promise<Response>((_resolve, reject) => {
          const signal = (d.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].signal as AbortSignal;
          signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    const pending = expandAmazonShortLink(input("https://a.co/d/x"), { enabled: true, timeoutMs: 50 }, d);
    await vi.advanceTimersByTimeAsync(60);
    expect(await pending).toEqual({ ok: false, reason: "timeout" });
  });

  it("AC-3: a network failure is network", async () => {
    const { d } = deps(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await expandAmazonShortLink(input("https://a.co/d/x"), ON, d)).toEqual({ ok: false, reason: "network" });
  });

  it("AC-6: names which short-link host it was, so amzn.to and a.co can be told apart", async () => {
    for (const [url, host] of [["https://a.co/d/x", "a.co"], ["https://AMZN.TO/x", "amzn.to"], ["https://evil.com/x", "other"]] as const) {
      const { d, log } = deps(async () => redirect(FULL).response);
      await expandAmazonShortLink(input(url), ON, d);
      expect(log.mock.calls[0][1].host).toBe(host);
    }
  });

  it("AC-6: logs one event with the outcome and ids only, never the link", async () => {
    for (const [url, answer] of [
      ["https://a.co/d/x", redirect(FULL).response],
      ["https://evil.com/x", redirect(FULL).response],
      ["https://a.co/d/x", redirect("https://evil.com/").response],
    ] as const) {
      const { d, log } = deps(async () => answer);
      await expandAmazonShortLink(input(url), ON, d);
      expect(log).toHaveBeenCalledTimes(1);
      const [event, fields] = log.mock.calls[0];
      expect(event).toBe("lists.short_link_expanded");
      expect(Object.keys(fields).sort()).toEqual(["host", "ms", "outcome", "user_id"]);
      expect(["a.co", "amzn.to", "other"]).toContain(fields.host);
      expect(JSON.stringify(fields)).not.toMatch(/a\.co\/|amazon\.com|evil\.com|B0FLDP8Y5W/);
    }
  });
});
