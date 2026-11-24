// Auto-lock (default 15 min idle). Pure timer logic; the background alarm and the panel both
// use it, so the vault locks even if the service worker was stopped.

export const DEFAULT_AUTO_LOCK_MINUTES = 15;

export class AutoLock {
  private last: number;

  constructor(
    public minutes = DEFAULT_AUTO_LOCK_MINUTES,
    now = Date.now(),
  ) {
    this.last = now;
  }

  touch(now = Date.now()): void {
    this.last = now;
  }

  setMinutes(m: number): void {
    this.minutes = Math.min(240, Math.max(1, Math.round(m)));
  }

  idleMs(now = Date.now()): number {
    return now - this.last;
  }

  shouldLock(now = Date.now()): boolean {
    return this.idleMs(now) >= this.minutes * 60_000;
  }

  /** Milliseconds until lock (0 if due). */
  remainingMs(now = Date.now()): number {
    return Math.max(0, this.minutes * 60_000 - this.idleMs(now));
  }
}
