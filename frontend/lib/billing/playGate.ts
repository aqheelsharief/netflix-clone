/*
| What a play button says and where it goes (doc 5, 6.1). Pure. Browsing is never gated; only the play action is.
| It is a convenience: the server still answers 402 to anyone who has no plan (the player handles that too).
| Admins and superadmins stream without a plan (D26): isFullAdmin in lib/roles.
*/
export type PlayGate = {
  state: "play" | "subscribe" | "loading";
  canPlay: boolean;
  disabled: boolean;
  /** Replaces a button's label ("Play" or "Resume S1:E3") only when the user cannot play. */
  label: (normal: string) => string;
  /** Replaces the destination only when the user cannot play. */
  href: (normal: string) => string;
};

export const SUBSCRIBE_HREF = "/pricing?reason=watch";
export const SUBSCRIBE_LABEL = "Subscribe to watch";

export function getPlayGate({ entitlement, isAdmin }: { entitlement: { allowed: boolean; loading: boolean }; isAdmin: boolean }): PlayGate {
  const state = isAdmin || entitlement.allowed ? "play" : entitlement.loading ? "loading" : "subscribe";
  return {
    state,
    canPlay: state === "play",
    disabled: state === "loading",
    label: (normal) => (state === "subscribe" ? SUBSCRIBE_LABEL : normal),
    href: (normal) => (state === "subscribe" ? SUBSCRIBE_HREF : normal),
  };
}
