/**
 * Per-group trading settings.
 *
 * Each source group can carry its own stake, leverage, entry rules and so on,
 * layered over the global settings: whatever a profile leaves out falls back to
 * the global value. A trade remembers the profile it was opened under, so the
 * monitor manages it with the same rules for its whole life even if the global
 * settings change in between.
 */
import { chatAllowed } from "./telegram";
import { GroupProfile, Settings } from "./types";

export interface ChatRef {
  id: string | number;
  username?: string | null;
  title?: string | null;
}

/** The first profile whose group matches this chat, or null. */
export function findProfile(settings: Settings, chat: ChatRef): GroupProfile | null {
  for (const p of settings.groupProfiles ?? []) {
    if (p.match?.trim() && chatAllowed(chat, [p.match])) return p;
  }
  return null;
}

/** Overrides merged over a base; blank values (null, undefined, "", NaN) mean
 *  "not set here" and keep the base, so an empty form field never zeroes a
 *  global setting. Arrays replace wholesale. */
function overlay(base: any, patch: any): any {
  if (patch === null || patch === undefined) return base;
  if (Array.isArray(patch)) return patch;
  if (typeof patch !== "object") {
    if (patch === "" || (typeof patch === "number" && Number.isNaN(patch))) return base;
    return patch;
  }
  const out: any = { ...(base ?? {}) };
  for (const k of Object.keys(patch)) out[k] = overlay(base?.[k], patch[k]);
  return out;
}

/** The settings that apply to a trade from the given profile. Unknown or
 *  missing profile ids yield the global settings unchanged - a profile deleted
 *  after a trade opened must not leave that trade unmanaged. */
export function applyProfile(settings: Settings, profileId?: string | null): Settings {
  if (!profileId) return settings;
  const p = (settings.groupProfiles ?? []).find((x) => x.id === profileId);
  if (!p) return settings;
  return { ...settings, trading: overlay(settings.trading, p.trading) };
}

export function profileLabel(settings: Settings, profileId?: string | null): string | null {
  if (!profileId) return null;
  const p = (settings.groupProfiles ?? []).find((x) => x.id === profileId);
  return p ? p.label || p.match : null;
}
