import { homeFaq } from "@/lib/faq";
import { COST_SCREEN, feeExampleNow } from "@/lib/fee-example";
import { llmsTxt } from "@/lib/llms-txt";
import { siteUrl } from "@/lib/site-url";

// A plain-text summary of GiftsAF for AI assistants (llmstxt.org).
export async function GET() {
  const fee = await feeExampleNow(COST_SCREEN.goodsCents);
  const body = llmsTxt(siteUrl(), homeFaq(fee && { goodsCents: COST_SCREEN.goodsCents, fee }));
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
