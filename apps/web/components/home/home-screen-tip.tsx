import { unstable_rethrow } from "next/navigation";
import { InstallTip } from "@/components/app-shell/install-tip";
import { appSettingInt } from "@/lib/app-settings";
import { logEvent } from "@/lib/log";

// Phones only, and only outside the installed app, on Give and My list. A tip
// never breaks the page: if its setting can't be read, it just isn't shown.
export async function HomeScreenTip({ forSharing = false }: { forSharing?: boolean } = {}) {
  try {
    return <InstallTip snoozeDays={await appSettingInt("install_tip_snooze_days")} forSharing={forSharing} />;
  } catch (error) {
    unstable_rethrow(error); // Next's end-of-prerender signal isn't a failure (ALL-87).
    logEvent("install_tip_failed", { error: error instanceof Error ? error.name : "unknown" });
    return null;
  }
}
