import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

// Tests that use the real local database (E5) share its app_settings switches
// (zinc_ordering_enabled, round_engine_enabled), which some of them flip. They
// run one file at a time, after the rest, so one file's switch can't change
// another's run (ALL-32).
const LOCAL_DB_TESTS = [
  "modules/lists/__tests__/reveals-db.test.ts",
  "modules/concierge/__tests__/code-columns-db.test.ts",
  "modules/concierge/__tests__/cost-record-db.test.ts",
  "modules/concierge/__tests__/idea-run-state-db.test.ts",
  "lib/__tests__/wiring.test.ts",
  "lib/__tests__/account-sizes-db.test.ts",
  "modules/concierge/__tests__/add-fact-db.test.ts",
  "test/erase-runbook-db.test.ts",
  "modules/concierge/__tests__/add-from-link.test.ts",
  "modules/concierge/__tests__/approval-db.test.ts",
  "modules/concierge/__tests__/approve-round-totals-db.test.ts",
  "modules/concierge/__tests__/approve-tax-db.test.ts",
  "modules/concierge/__tests__/card-db.test.ts",
  "modules/concierge/__tests__/fix-address-db.test.ts",
  "modules/concierge/__tests__/card-placing-db.test.ts",
  "modules/concierge/__tests__/card-payments-history-db.test.ts",
  "modules/concierge/__tests__/card-removed-hold-db.test.ts",
  "modules/concierge/__tests__/capture-store-scope.test.ts",
  "modules/concierge/__tests__/fanout-db.test.ts",
  "modules/concierge/__tests__/morning-db.test.ts",
  "modules/concierge/__tests__/free-account-db.test.ts",
  "modules/concierge/__tests__/gifts-in-progress-db.test.ts",
  "modules/concierge/__tests__/health-db.test.ts",
  "modules/concierge/__tests__/heartbeat-db.test.ts",
  "modules/concierge/__tests__/idea-daily-limit.test.ts",
  "modules/concierge/__tests__/idea-store.test.ts",
  "modules/concierge/__tests__/idea-tax-db.test.ts",
  "modules/concierge/__tests__/inbound-store.test.ts",
  "modules/concierge/__tests__/limits-db.test.ts",
  "modules/concierge/__tests__/list-buy-db.test.ts",
  "modules/concierge/__tests__/direct-buy-db.test.ts",
  "modules/concierge/__tests__/list-buy-shown-db.test.ts",
  "modules/concierge/__tests__/list-buy-address-db.test.ts",
  "modules/concierge/__tests__/list-buy-tax-db.test.ts",
  "modules/concierge/__tests__/list-buy-check-price-db.test.ts",
  "modules/concierge/__tests__/list-quote-db.test.ts",
  "modules/concierge/__tests__/idea-walmart-setting-db.test.ts",
  "modules/concierge/__tests__/page-photo-walmart-shipping-db.test.ts",
  "modules/concierge/__tests__/gifts-on-order-db.test.ts",
  "modules/concierge/__tests__/mark-arrived.test.ts",
  "modules/concierge/__tests__/moved-dates-db.test.ts",
  "modules/concierge/__tests__/no-credit-db.test.ts",
  "modules/concierge/__tests__/no-new-ideas-db.test.ts",
  "modules/concierge/__tests__/notify-store.test.ts",
  "modules/concierge/__tests__/placing-race.test.ts",
  "modules/concierge/__tests__/purchase.test.ts",
  "modules/concierge/__tests__/reactions-ask-db.test.ts",
  "modules/concierge/__tests__/reactions-db.test.ts",
  "modules/concierge/__tests__/reactions-race.test.ts",
  "modules/concierge/__tests__/quote-db.test.ts",
  "modules/concierge/__tests__/reprice-db.test.ts",
  "modules/concierge/__tests__/reprice-open-db.test.ts",
  "modules/concierge/__tests__/replace.test.ts",
  "modules/concierge/__tests__/replace-tax-db.test.ts",
  "modules/concierge/__tests__/round-engine-held-address.test.ts",
  "modules/concierge/__tests__/round-engine-held-failures.test.ts",
  "modules/concierge/__tests__/round-engine-held-holds.test.ts",
  "modules/concierge/__tests__/round-engine-moved-db.test.ts",
  "modules/concierge/__tests__/round-engine-store-cancel.test.ts",
  "modules/concierge/__tests__/storage-limits-db.test.ts",
  "modules/concierge/__tests__/tax-rate-db.test.ts",
  "modules/concierge/__tests__/tracking-delivered.test.ts",
  "modules/concierge/__tests__/tracking-news.test.ts",
  "modules/concierge/__tests__/tracking-shipped.test.ts",
  "modules/concierge/__tests__/ways-out-db.test.ts",
  "modules/concierge/__tests__/zinc-connect.test.ts",
  "modules/concierge/__tests__/zinc-app-webhook-db.test.ts",
  "modules/concierge/__tests__/zinc-events.test.ts",
  "modules/concierge/__tests__/zinc-tracking-events.test.ts",
  "modules/lists/__tests__/add-item-db.test.ts",
  "modules/lists/__tests__/amazon-lookup-db.test.ts",
  "modules/lists/__tests__/short-link-db.test.ts",
  "modules/lists/__tests__/person-link.test.ts",
  "modules/lists/__tests__/photo-repair-db.test.ts",
  "modules/lists/__tests__/save-list.test.ts",
];
const EXCLUDE = ["node_modules", ".next", "scripts", "e2e", "e2e-live"];

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
  test: {
    // Logic tests run in plain Node; only component tests (.tsx, .jsx) pay for the fake
    // browser and its setup file. A .ts test that needs a browser says `@vitest-environment jsdom`.
    environment: "node",
    globals: true,
    pool: "threads",
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["**/*.{test,spec}.{js,ts}"],
          exclude: [...EXCLUDE, ...LOCAL_DB_TESTS],
        },
      },
      {
        extends: true,
        test: {
          name: "unit-dom",
          environment: "jsdom",
          setupFiles: ["./test/setup.ts"],
          include: ["**/*.{test,spec}.{jsx,tsx}"],
          exclude: [...EXCLUDE, ...LOCAL_DB_TESTS],
        },
      },
      {
        extends: true,
        test: {
          name: "local-db",
          include: LOCAL_DB_TESTS,
          exclude: EXCLUDE,
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
