/** How much of a repository a read covers; a full read includes the status. */
export type ReadKind = "status" | "full";

export interface ReadRequest {
  kind: ReadKind;
  /** A failure isn't shown: nobody asked for this read */
  quiet: boolean;
}

export const widerRead = (a: ReadKind | null, b: ReadKind): ReadKind => (a === "full" || b === "full" ? "full" : "status");

const merged = (a: ReadRequest, b: ReadRequest | null | undefined): ReadRequest => (b ? { kind: widerRead(a.kind, b.kind), quiet: a.quiet && b.quiet } : a);

/**
 * How long a change on disk waits before it is read: half a second for the changes that follow it, and longer after a
 * slow read. While files keep changing, reading takes at most a quarter of the time. (ms)
 */
export function readDelay(took: number, sinceFinished: number | null): number {
  return sinceFinished == null ? 500 : Math.max(500, Math.min(took * 3, 10_000) - sinceFinished);
}

/**
 * Reads one repository one read at a time. A newer request stops the read under way and takes over its work, so a slow
 * repository never has two reads competing for the disk and the CPU. (macOS: ReadQueue)
 */
export class ReadQueue {
  private next: ReadRequest | null = null;
  private running: { request: ReadRequest; stop: AbortController } | null = null;
  private loop: Promise<void> | null = null;
  private finished: number | null = null;
  private took = 0;

  /** `read` gets a signal that aborts once a newer request makes it out of date; `idle` follows the last read. */
  constructor(
    private readonly read: (request: ReadRequest, signal: AbortSignal) => Promise<void>,
    private readonly idle: () => void = () => undefined,
  ) {}

  get isReading() {
    return this.loop != null;
  }

  /** How long a change on disk waits before it is read (ms) */
  get delay() {
    return readDelay(this.took, this.finished == null ? null : performance.now() - this.finished);
  }

  /** Resolves once the repository was read as it is now, by this request or a newer one. */
  run(kind: ReadKind, quiet: boolean): Promise<void> {
    this.next = merged(merged({ kind, quiet }, this.next), this.running?.request);
    this.running?.stop.abort();
    return (this.loop ??= this.readAll());
  }

  /** Stops reading, because the repository closes or another one opens. */
  cancel() {
    this.next = null;
    this.running?.stop.abort();
  }

  private async readAll() {
    // the caller has the promise before the first read starts
    await Promise.resolve();
    while (this.next) {
      const request = this.next;
      this.next = null;
      const stop = new AbortController();
      const started = performance.now();
      this.running = { request, stop };
      try {
        await this.read(request, stop.signal);
      } catch (e) {
        console.error(e);
      }
      this.running = null;
      if (!stop.signal.aborted) {
        this.finished = performance.now();
        this.took = this.finished - started;
      }
    }
    this.loop = null;
    this.idle();
  }
}

/** Promise.all that, when one fails, waits for the others too: nothing of a stopped read is left running. */
export async function allSettled<T extends readonly unknown[]>(work: readonly [...{ [K in keyof T]: Promise<T[K]> }]): Promise<T> {
  try {
    return (await Promise.all(work)) as unknown as T;
  } catch (e) {
    await Promise.allSettled(work);
    throw e;
  }
}
