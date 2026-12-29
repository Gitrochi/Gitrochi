/** How many worktrees are read at the same time */
export const PARALLEL_WORKTREES = 2;
const SWEEP = 60;

interface Entry {
  changed: boolean;
  readAt: number | null;
  took: number;
}

/**
 * Which of the other worktrees to read again: those that changed since their last read, a slow one less often, and each
 * once a minute in case a change went unnoticed. Times are in seconds. (macOS: WorktreeChecks)
 */
export class WorktreeChecks {
  private entries = new Map<string, Entry>();

  private entry(path: string): Entry {
    let e = this.entries.get(path);
    if (!e) this.entries.set(path, (e = { changed: true, readAt: null, took: 0 }));
    return e;
  }

  changed(paths: Iterable<string>) {
    for (const path of paths) this.entry(path).changed = true;
  }

  /** The worktrees to read now, the longest unread first */
  due(paths: string[], now: number): string[] {
    const readAt = (path: string) => this.entries.get(path)?.readAt ?? -Infinity;
    return paths
      .filter((path) => {
        const e = this.entries.get(path);
        if (e?.readAt == null) return true;
        const age = now - e.readAt;
        return age >= SWEEP || (e.changed && age >= e.took * 10);
      })
      .sort((a, b) => (readAt(a) === readAt(b) ? 0 : readAt(a) - readAt(b)));
  }

  /** A change from here on needs another read. */
  started(path: string) {
    this.entry(path).changed = false;
  }

  finished(path: string, took: number, now: number) {
    Object.assign(this.entry(path), { took, readAt: now });
  }

  clear() {
    this.entries.clear();
  }
}
