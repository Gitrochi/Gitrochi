import { samePath } from "@/shared/config";

/**
 * Which saved tabs open again at launch: the ones open when Gitrochi last saved its tabs that are pinned. `pinned` is
 * null until the first launch that knows about pinning; that launch pins every saved tab so nobody loses tabs on
 * update. (macOS: Workspace.pinnedRestore)
 */
export function pinnedRestore(open: readonly string[], pinned: readonly string[] | null): { restore: string[]; pinned: string[] } {
  const kept = pinned ? [...pinned] : [...open];
  const restore: string[] = [];
  for (const path of open) if (kept.some((p) => samePath(p, path)) && !restore.some((p) => samePath(p, path))) restore.push(path);
  return { restore, pinned: kept };
}

/** The pinned list with `path` added or removed */
export function setPinnedPath(pinned: readonly string[], path: string, on: boolean): string[] {
  const rest = pinned.filter((p) => !samePath(p, path));
  return on ? [...rest, path] : rest;
}

/** Pinned tabs first, each group keeping its order; the same array when nothing moves */
export function pinnedFirst<T>(tabs: T[], isPinned: (tab: T) => boolean): T[] {
  const ordered = [...tabs.filter(isPinned), ...tabs.filter((tab) => !isPinned(tab))];
  return ordered.every((tab, index) => tab === tabs[index]) ? tabs : ordered;
}
