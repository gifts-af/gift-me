import { test, type Page } from "@playwright/test";

// Layout tests run on all three browsers only when tagged (T62, ALL-107), so
// every layout check here refuses to run in an untagged test.
function requireLayoutTag() {
  if (!test.info().tags.includes("@layout")) {
    throw new Error(
      `"${test.info().title}" checks layout, so tag this test @layout (T62): ` +
        `test("…", { tag: "@layout" }, async ({ page }) => …). Untagged tests run on the iPhone only.`,
    );
  }
}

/** How many pixels the page scrolls sideways; 0 means it fits the screen. */
export async function scrollsSideways(page: Page): Promise<number> {
  requireLayoutTag();
  return page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));
}

// The smallest comfortable tap target (Apple's Human Interface Guidelines).
export const MIN_TAP_PX = 44;

/**
 * What would make a page awkward on a phone, in plain words (ALL-60): it
 * scrolls sideways, a link button is too small to tap, or text runs past the
 * edge of the screen. An empty list means it's fine.
 */
export async function phoneLayoutProblems(page: Page): Promise<string[]> {
  requireLayoutTag();
  const wrapped = (await wrappedButtons(page)).map((label) => `"${label}" button label doesn't fit on one line`);
  return wrapped.concat(await page.evaluate((minTap) => {
    const problems: string[] = [];
    const width = document.documentElement.clientWidth;
    const scrollWidth = document.documentElement.scrollWidth;
    if (scrollWidth > width) problems.push(`scrolls sideways: ${scrollWidth}px of content on a ${width}px screen`);

    // A link stretched over its card with an absolute, inset-0 ::after (the
    // person cards on Home) is tapped anywhere on the card, so measure the card
    // (ALL-109). Any other ::after, such as an underline, is only decoration.
    const tapHeight = (link: HTMLAnchorElement) => {
      const own = link.getBoundingClientRect().height;
      const after = getComputedStyle(link, "::after");
      const fills = [after.top, after.right, after.bottom, after.left].every((v) => v === "0px");
      if (after.position !== "absolute" || after.content === "none" || !fills) return own;
      let box = link.parentElement;
      while (box && getComputedStyle(box).position === "static") box = box.parentElement;
      return Math.max(own, box?.getBoundingClientRect().height ?? 0);
    };

    for (const link of document.querySelectorAll("a")) {
      const height = tapHeight(link);
      // A hidden link can't be tapped, such as a page kept in the background.
      if (link.checkVisibility({ checkVisibilityCSS: true }) && height < minTap) {
        problems.push(`"${link.textContent?.trim()}" is ${height.toFixed(1)}px tall, under ${minTap}px to tap`);
      }
    }

    for (const el of document.body.querySelectorAll("*")) {
      const ownText = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
      if (!ownText) continue;
      const { right } = el.getBoundingClientRect();
      if (right > width + 0.5) problems.push(`"${el.textContent?.trim().slice(0, 40)}" runs past the edge`);
    }
    return problems;
  }, MIN_TAP_PX));
}

/**
 * The labels of visible buttons whose text wraps or spills out of the button
 * (design/ui.md: button text stays on one line). A button is a <button> or anything drawn by `Button`
 * (data-slot="button"). Only a single run of text spilling onto a second line
 * counts, so a card-like button with stacked lines of its own is fine.
 * Doesn't need the @layout tag: the gallery uses it to sweep every screen.
 */
export async function wrappedButtons(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('button, [data-slot="button"]')) {
      if (!el.checkVisibility({ checkVisibilityCSS: true })) continue;
      const label = el.innerText.replace(/\s+/g, " ").trim().slice(0, 60);
      const box = el.getBoundingClientRect();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim()) continue;
        // Screen-reader-only text is clipped to 1px, so it always "wraps".
        if (node.parentElement?.closest(".sr-only")) continue;
        // Content inside a button, such as a fact on What we know, may wrap.
        if (node.parentElement?.closest("[data-wraps]")) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        const tops = new Set(rects.map((r) => Math.round(r.top)));
        // `Button` never wraps, so a label too long for it spills out instead.
        const spills = rects.some((r) => r.left < box.left - 1 || r.right > box.right + 1);
        if (tops.size > 1 || spills) {
          found.push(label);
          break;
        }
      }
    }
    return found;
  });
}
