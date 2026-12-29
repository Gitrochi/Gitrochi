import { changeId, changePaths, type FileChange } from "@/entities/git";

/** Few enough for one command line, whose length Windows limits to 32,767 characters */
const BATCH_FILES = 100;
const BATCH_CHARACTERS = 12_000;

/**
 * Which changed files get their added and removed lines counted: those with a row on screen, once after each status
 * read. Counting makes git compare whole files, so doing it for every file of a large change keeps the CPU busy for
 * numbers nobody sees. (macOS: LineStatRequests)
 */
export class LineStatRequests {
  private visible: FileChange[] = [];
  private counted = new Set<string>();

  /** The files whose rows are on screen now */
  show(files: FileChange[]) {
    this.visible = files;
  }

  /** The status was read again, so every count may be out of date. */
  invalidate() {
    this.counted.clear();
  }

  /** The next files to count; empty when every file on screen has been. */
  take(): FileChange[] {
    const batch: FileChange[] = [];
    let characters = 0;
    for (const change of this.visible) {
      if (change.kind === "untracked" || this.counted.has(changeId(change))) continue;
      characters += changePaths(change).reduce((n, p) => n + p.length + 3, 0);
      if (batch.length && (batch.length === BATCH_FILES || characters > BATCH_CHARACTERS)) break;
      batch.push(change);
      this.counted.add(changeId(change));
    }
    return batch;
  }
}
