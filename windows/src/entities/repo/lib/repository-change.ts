import { type ReadKind, widerRead } from "./read-queue";
import { slash } from "@/shared/config";

/** Where a repository keeps its files */
export interface RepositoryPlace {
  root: string;
  gitDir: string;
  /** The .git folder every worktree shares; the same as gitDir in the main worktree */
  commonDir: string;
  /** The other worktrees; one may sit inside this one or around it */
  others: { path: string; branch: string | null; isMain: boolean }[];
}

export interface RepositoryChange {
  read: ReadKind | null;
  /** Paths of the other worktrees that changed */
  worktrees: Set<string>;
}

const key = (path: string) => slash(path).replace(/\/+$/, "").toLowerCase();

/** `path` within `folder`, "" for the folder itself and null when it is elsewhere */
const inside = (folder: string, path: string) => (path === folder ? "" : path.startsWith(folder + "/") ? path.slice(folder.length + 1) : null);

/**
 * What files that changed on disk mean for a repository: how much of it to read again, and which of its other worktrees
 * changed. "*" stands for more files than the watcher could list. (macOS: RepositoryChange)
 */
export function repositoryChange(paths: string[], place: RepositoryPlace): RepositoryChange {
  const change: RepositoryChange = { read: null, worktrees: new Set() };
  const others = place.others.map((w) => ({ ...w, key: key(w.path) }));
  const main = others.find((w) => w.isMain)?.path;
  const gitDir = key(place.gitDir);
  const commonDir = key(place.commonDir);
  // the longest first, because one folder may hold another
  const folders = [{ key: key(place.root), path: null as string | null }, ...others].sort((a, b) => b.key.length - a.key.length);
  const needs = (kind: ReadKind) => { change.read = widerRead(change.read, kind); };
  const touch = (list: { path: string }[]) => { for (const w of list) change.worktrees.add(w.path); };

  const git = (rel: string, own: boolean) => {
    // gitrochi/ holds the repository index, which syncs after reloads: watching it would loop
    if (!rel || rel.startsWith("objects") || rel.startsWith("logs/") || rel.endsWith(".lock") || rel.startsWith("lfs/") || rel.startsWith("gitrochi/") || rel === "worktrees") return;
    if (rel.startsWith("worktrees/")) {
      // another worktree's own HEAD and index
      const [, name, ...rest] = rel.split("/");
      // git names the folder after the worktree's, unless that name was taken or the worktree moved
      const named = others.filter((w) => !w.isMain && w.key.endsWith("/" + name));
      touch(named.length ? named : others);
      // the list of worktrees shows each one's HEAD, and gains and loses them with these files
      if (["head", "gitdir", "locked"].includes(rest.join("/"))) needs("full");
    } else if (rel === "index") {
      if (own) needs("status");
      else if (main) change.worktrees.add(main);
    } else {
      needs("full");
      if (rel === "head") {
        if (!own && main) change.worktrees.add(main);
      } else if (rel.startsWith("refs/heads/")) {
        const branch = rel.slice("refs/heads/".length);
        touch(others.filter((w) => w.branch?.toLowerCase() === branch));
      } else if ((rel.startsWith("refs/") && rel !== "refs/heads") || rel === "packed-refs") {
        // every worktree is compared with its branch on the server
        touch(others);
      }
    }
  };

  for (const raw of paths) {
    if (raw === "*") {
      needs("full");
      touch(others);
      continue;
    }
    const path = key(raw);
    const own = inside(gitDir, path);
    const shared = own == null ? inside(commonDir, path) : null;
    if (own != null) git(own, true);
    else if (shared != null) git(shared, false);
    else {
      const other = folders.find((f) => inside(f.key, path) != null)?.path;
      if (other) change.worktrees.add(other);
      else needs("status");
    }
  }
  return change;
}
