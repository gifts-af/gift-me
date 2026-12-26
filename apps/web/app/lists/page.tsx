import { headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { Suspense } from "react";
import { saveMyAddressAction, setSharingAction } from "@/app/settings/address-actions";
import { saveDisplayName } from "@/app/settings/actions";
import { ShareAddressSwitch } from "@/components/address/share-address-switch";
import { AppNav } from "@/components/app-shell/app-nav";
import { BirthdayHint } from "@/components/birthday-hint";
import { HomeScreenTip } from "@/components/home/home-screen-tip";
import { TopBar } from "@/components/app-shell/top-bar";
import { ThemeToggle } from "@/components/theme-toggle";
import { getSharing, type Sharing } from "@/lib/account-address";
import { birthdaySharingOn, getMyBirthday, type MyBirthday } from "@/lib/account-birthday";
import { getMySizes, sizesSharingOn, type MySizes } from "@/lib/account-sizes";
import { appSettingInt } from "@/lib/app-settings";
import { installPlatform } from "@/lib/install-tip";
import { iphoneShortcutUrl } from "@/lib/iphone-shortcut";
import { errorFields, logEvent } from "@/lib/log";
import type { SizeKind } from "@/lib/size-kinds";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { saveOneSizeAction } from "@/app/settings/sizes-actions";
import {
  cameThroughShare,
  ClaimedSection,
  GiftApp,
  GiftAppSkeleton,
  getMyList,
  getMyReveals,
  markRevealsSeenAction,
  RevealDialog,
} from "@/modules/lists";
import { hideShortcutLinkAction } from "./actions";

// The favorites limit (list_max_favorites). A failed read hides the stars
// rather than the list.
async function maxFavorites(userId: string): Promise<number | null> {
  try {
    return await appSettingInt("list_max_favorites");
  } catch (error) {
    unstable_rethrow(error);
    logEvent("lists.favorites_setting_failed", { user_id: userId, ...errorFields(error) });
    return null;
  }
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// What My list needs for the iPhone Shortcut link, if it's set. An iPhone's
// user agent says so, and a signed-in account says whether it's done with the
// link, so the server draws it (or doesn't) and nothing moves; an iPad that
// reports a Mac, and a guest's device, are read after mount. Anything failing
// here hides the link, never the list.
async function shortcutFor(searchParams: SearchParams, hidden: Promise<boolean> | null) {
  try {
    const url = await iphoneShortcutUrl(createAdminClient());
    if (!url) return null;
    return {
      url,
      onIos: installPlatform((await headers()).get("user-agent") ?? "", 0) === "ios",
      arrived: cameThroughShare(await searchParams),
      account: hidden && { hidden: await hidden, remember: hideShortcutLinkAction },
    };
  } catch (error) {
    unstable_rethrow(error);
    logEvent("iphone_shortcut.unreadable", errorFields(error));
    return null;
  }
}

// On Android, adding GiftsAF to the Home Screen puts it in the Share menu.
// GiftApp shows it only where the iPhone Shortcut line doesn't.
const installTip = (
  <Suspense fallback={null}>
    <HomeScreenTip forSharing />
  </Suspense>
);

// Reads the session cookie, so it has to render inside <Suspense> under
// cacheComponents. Works signed in or out; a guest's list isn't saved.
async function ListLoader({ searchParams }: { searchParams: SearchParams }) {
  // The cookie read comes first: the admin client can't be made while the page prerenders.
  const initial = await getMyList();
  if (!initial) return <GiftApp initial={initial} shortcut={await shortcutFor(searchParams, null)} installTip={installTip} />;
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  // ALL-136: no name yet means Share asks for one. A failed read doesn't ask.
  // The same row says whether the account is done with the iPhone Shortcut
  // link; a failed read shows it rather than hiding it for good.
  const profileRead = Promise.resolve(supabase.from("profiles").select("display_name, iphone_shortcut_hidden_at").maybeSingle());
  const [sharing, birthday, birthdayOn, profile, sizes, sizesOn, favoritesLimit, shortcut, reveals] = await Promise.all([
    userId ? getSharing(supabase, userId) : Promise.resolve<Sharing>({ kind: "unavailable" }),
    userId ? getMyBirthday(supabase, userId) : Promise.resolve<MyBirthday>({ kind: "unavailable" }),
    userId ? birthdaySharingOn(appSettingInt) : false,
    profileRead,
    userId ? getMySizes(supabase, userId) : Promise.resolve<MySizes>({ status: "unavailable" }),
    userId ? sizesSharingOn(appSettingInt) : false,
    userId ? maxFavorites(userId) : null,
    shortcutFor(
      searchParams,
      profileRead.then((read) => !!read.data?.iphone_shortcut_hidden_at),
    ),
    userId ? getMyReveals(userId) : null,
  ]);
  // Sizes not saved yet, which adding a gift may ask for. Unread sizes ask for none.
  const missingSizes =
    sizesOn && sizes.status === "loaded"
      ? (Object.entries(sizes.items) as [SizeKind, unknown][])
          .filter(([kind, item]) => item === null && kind !== "color")
          .map(([kind]) => kind)
      : null;
  const needsName = !profile.error && profile.data != null && !profile.data.display_name;
  return (
    <GiftApp
      initial={initial}
      needsName={needsName}
      saveName={saveDisplayName}
      sizeAsk={missingSizes && userId ? { missing: missingSizes, save: saveOneSizeAction, userId } : null}
      maxFavorites={favoritesLimit}
      shortcut={shortcut}
      installTip={installTip}
      shareHint={birthdayOn && birthday.kind === "none" ? <BirthdayHint /> : null}
      footer={<ShareAddressSwitch sharing={sharing} saveAction={saveMyAddressAction} setSharingAction={setSharingAction} />}
      claimed={reveals && <ClaimedSection groups={reveals.groups} />}
      reveal={
        reveals?.unseen && (
          <RevealDialog
            greeting={reveals.unseen.greeting}
            gifts={reveals.unseen.gifts}
            stillOnList={initial.items.length}
            onSeen={markRevealsSeenAction}
          />
        )
      }
    />
  );
}

// This page works signed out, so what fills the bar waits for the session.
// Until then the logo shows alone; the row keeps its height (ALL-95).
async function ListsBarEnd() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (data?.claims?.sub) return <AppNav current="get" />;
  return (
    <div className="ml-auto">
      <ThemeToggle />
    </div>
  );
}

export default function ListsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <>
      <TopBar>
        <Suspense fallback={null}>
          <ListsBarEnd />
        </Suspense>
      </TopBar>
      <Suspense fallback={<GiftAppSkeleton />}>
        <ListLoader searchParams={searchParams} />
      </Suspense>
    </>
  );
}
