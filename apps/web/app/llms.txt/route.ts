import { homeFaq } from "@/lib/faq";
import { FAQ_EXAMPLE_GOODS_CENTS, feeExampleNow } from "@/lib/fee-example";
import { llmsTxt } from "@/lib/llms-txt";
import { siteUrl } from "@/lib/site-url";

// A plain-text summary of GiftsAF for AI assistants (llmstxt.org).
export async function GET() {
  const fee = await feeExampleNow(FAQ_EXAMPLE_GOODS_CENTS);
  const body = llmsTxt(siteUrl(), homeFaq(fee && { goodsCents: FAQ_EXAMPLE_GOODS_CENTS, fee }));
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
