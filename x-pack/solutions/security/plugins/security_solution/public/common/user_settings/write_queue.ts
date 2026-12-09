/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';
import type { Observable } from 'rxjs';
import { isEqual } from 'lodash';

/**
 * POC write queue in front of Core User Storage.
 *
 * Why it exists: `UserStorageClient.set` is not optimistic, debounced or serialized, and the server
 * persists with a seqNo-checked saved object `update`. Concurrent writes to the same user document
 * fail with `version_conflict_engine_exception` and the value is lost. Spike results (direct server
 * client, all writes in flight at once): 5/10 lost on a fresh document, 6/10 on an existing one,
 * 40/50 same-key writes rejected.
 *
 * What it does: keeps the latest value per key, debounces, and sends one request at a time.
 * Retries on 409 / 5xx / network errors with backoff. While a write is pending or retrying, its value
 * stays readable via `getPending`, so the UI does not jump. When retries run out, or on a
 * non-retryable error, the write is dropped silently and reads fall back to the last saved value.
 *
 * Outbox: every enqueued value is also written synchronously to `sessionStorage` until the server
 * confirms it. Each entry records the space it was written in and the server value it replaced, so a
 * new page only replays it in the same space and only when the server still holds that older value
 * (a newer change from another browser is never overwritten). The server only sees a write about a second after the change, so a reload in that
 * window would otherwise render the old preloaded value. A new page replays the outbox (see
 * `replayOutbox`), so reads see the unsaved value immediately and the write is retried. Entries
 * expire quickly and `sessionStorage` is per tab, which limits stale values reaching another
 * session or user on a shared browser.
 *
 * Limitation: it only serializes writes within one browser tab. Two tabs can still conflict, which
 * is why 409 is retried here.
 *
 * Potential Core fix (would make this layer unnecessary for conflicts and cover multi-tab):
 * in `UserStorageClient.set` (src/core/packages/user-storage/server-internal), retry the
 * `soClient.update` on a version conflict with a small bounded backoff. Today the retry only covers
 * the create-vs-create race. Optimistic cache updates and a `keepalive` flush on page unload (done
 * in `use_user_setting.ts` for now) would still belong in the browser client.
 */

interface UserSettingsWriter {
  set: <T>(key: string, value: T) => Promise<T>;
  /** Cached server value, used to detect that an outbox entry is stale. */
  peek?: (key: string) => unknown;
}

const DEBOUNCE_MS = 1000;
const MAX_RETRIES = 5;
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 10000;

const getStatus = (error: unknown): number | undefined => {
  const { response, body, statusCode } = error as {
    response?: { status?: number };
    body?: { statusCode?: number };
    statusCode?: number;
  };
  return response?.status ?? body?.statusCode ?? statusCode;
};

/** No status means the request never got a response (network error): retry. */
const isRetryable = (error: unknown): boolean => {
  const status = getStatus(error);
  return status === undefined || status === 409 || status >= 500;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const OUTBOX_STORAGE_KEY = 'securitySolution.userSettings.outbox';
const OUTBOX_MAX_AGE_MS = 5 * 60 * 1000;

interface OutboxEntry {
  key: string;
  value: unknown;
  /** Server value at the time of the change. */
  base?: unknown;
  /** Space (base path) the change was made in. */
  context: string;
  /** User who made the change, once known. */
  user?: string;
  at: number;
}

/** Keyed by space and setting key, so the same setting in two spaces never shares an entry. */
type Outbox = Record<string, OutboxEntry>;

const getOutboxId = (context: string, key: string): string => `${context}\u0000${key}`;

/** Reads, updates and saves the outbox. Storage failures are ignored: the in-memory queue still works. */
const updateOutbox = (update: (outbox: Outbox) => void): void => {
  try {
    const outbox: Outbox = JSON.parse(window.sessionStorage.getItem(OUTBOX_STORAGE_KEY) ?? '{}');
    update(outbox);
    if (Object.keys(outbox).length === 0) {
      window.sessionStorage.removeItem(OUTBOX_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(outbox));
    }
  } catch {
    // unavailable or corrupt storage
  }
};

type WriteResult = 'saved' | 'rejected' | 'superseded' | 'exhausted';

export class UserSettingsWriteQueue {
  private readonly writer: UserSettingsWriter;

  /** Latest value per key that has not been sent yet. */
  private readonly pending = new Map<string, unknown>();
  /** Values currently being sent (or retried); still readable until confirmed. */
  private readonly inFlight = new Map<string, unknown>();
  private readonly changesSubject = new Subject<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private draining: Promise<void> | undefined;
  private readonly context: string;
  private user: string | undefined;
  /** Keys that were picked up from the outbox and not written by this page. */
  private readonly replayed = new Set<string>();
  /** Called once the server confirmed the latest value of a key. */
  private readonly savedCallbacks = new Map<string, () => void>();

  /** Emits a key whenever its pending value changes or settles. */
  public readonly changes$: Observable<string>;

  /** True until the current user is known (see `setUser`), when `requireUser` is set. */
  private waitingForUser: boolean;

  /**
   * @param context identifies the space the page runs in; outbox entries from another one are ignored.
   * @param requireUser hold all writes until `setUser` or `userUnknown` is called, so values replayed
   *   from the outbox are never sent for a user other than the one who made them.
   */
  constructor(writer: UserSettingsWriter, context: string = '', requireUser: boolean = false) {
    this.writer = writer;
    this.context = context;
    this.waitingForUser = requireUser;
    this.changes$ = this.changesSubject.asObservable();
  }

  /** Latest value not yet confirmed by the server, or `undefined` when the server copy is current. */
  public getPending<T>(key: string): T | undefined {
    if (this.pending.has(key)) return this.pending.get(key) as T;
    if (this.inFlight.has(key)) return this.inFlight.get(key) as T;
    return undefined;
  }

  /**
   * Every value the server may not have yet (pending or in flight), latest per key. While the current
   * user is unknown, values replayed from the outbox are left out: they may belong to someone else.
   */
  public getUnsaved(): Array<[string, unknown]> {
    return [...new Map([...this.inFlight, ...this.pending])].filter(
      ([key]) => !(this.waitingForUser && this.replayed.has(key))
    );
  }

  /** `onSaved` runs when the server confirmed this value (not when a newer one replaced it first). */
  public enqueue<T>(key: string, value: T, onSaved?: () => void): void {
    this.pending.set(key, value);
    if (onSaved) this.savedCallbacks.set(key, onSaved);
    else this.savedCallbacks.delete(key);
    const base = this.writer.peek?.(key);
    const id = getOutboxId(this.context, key);
    updateOutbox((outbox) => {
      // keep the base of the first unsaved change: it is what the server holds
      const previousBase = outbox[id] ? outbox[id].base : base;
      outbox[id] = {
        key,
        value,
        base: previousBase,
        context: this.context,
        user: this.user,
        at: Date.now(),
      };
    });
    this.replayed.delete(key);
    this.changesSubject.next(key);
    this.schedule();
  }

  /**
   * Tells the queue who the current user is. Replayed values that another user left in this tab are
   * dropped, and unsaved values from before the user was known are tagged with it.
   */
  public setUser(user: string): void {
    this.user = user;
    this.waitingForUser = false;
    updateOutbox((outbox) => {
      Object.entries(outbox).forEach(([id, entry]) => {
        if (entry.context !== this.context) return;
        if (entry.user === undefined) {
          entry.user = user;
        } else if (entry.user !== user) {
          delete outbox[id];
          if (this.replayed.delete(entry.key)) {
            this.pending.delete(entry.key);
            this.changesSubject.next(entry.key);
          }
        }
      });
    });
    if (this.pending.size > 0) this.schedule();
  }

  /**
   * The current user could not be determined: values replayed from the outbox cannot be attributed
   * to this user, so they are dropped. Writes are released for what the page itself changed.
   */
  public userUnknown(): void {
    this.waitingForUser = false;
    updateOutbox((outbox) => {
      Object.entries(outbox).forEach(([id, entry]) => {
        if (entry.context === this.context && this.replayed.has(entry.key)) delete outbox[id];
      });
    });
    this.replayed.forEach((key) => {
      this.pending.delete(key);
      this.changesSubject.next(key);
    });
    this.replayed.clear();
    if (this.pending.size > 0) this.schedule();
  }

  /**
   * Picks up values a previous page left unsaved (see the outbox note above) and queues them for
   * writing. Call once, right after creating the queue and before anything reads from it.
   */
  public replayOutbox(): void {
    const now = Date.now();
    updateOutbox((outbox) => {
      Object.entries(outbox).forEach(([id, { key, value, base, context, at }]) => {
        if (now - at > OUTBOX_MAX_AGE_MS) {
          delete outbox[id];
          return;
        }
        // another space: leave it for the page that wrote it
        if (context !== this.context || this.pending.has(key)) return;
        const current = this.writer.peek?.(key);
        // the server already has it, or changed since (for example from another browser): drop it
        if (this.writer.peek && (isEqual(current, value) || !isEqual(current, base))) {
          delete outbox[id];
          return;
        }
        this.pending.set(key, value);
        this.replayed.add(key);
      });
    });
    if (this.pending.size > 0) this.schedule();
  }

  /** Sends everything now. Resolves when the queue is empty. */
  public async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    await this.drain();
  }

  /** (Re)starts the debounce timer. */
  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.drain();
    }, DEBOUNCE_MS);
  }

  /** One drain loop at a time: this is what serializes writes. */
  private drain(): Promise<void> {
    // nothing is sent before the owner of the replayed values is known
    if (this.waitingForUser) return Promise.resolve();
    if (!this.draining) {
      this.draining = this.run().finally(() => {
        this.draining = undefined;
        // values enqueued while the last request was finishing
        if (this.pending.size > 0 && !this.timer) this.schedule();
      });
    }
    return this.draining;
  }

  private async run(): Promise<void> {
    while (this.pending.size > 0) {
      const [key, value] = this.pending.entries().next().value as [string, unknown];
      this.pending.delete(key);
      this.inFlight.set(key, value);
      const result = await this.writeWithRetry(key, value);
      if (result === 'saved') this.savedCallbacks.get(key)?.();
      if (result === 'saved' || result === 'rejected') {
        this.savedCallbacks.delete(key);
        const id = getOutboxId(this.context, key);
        updateOutbox((outbox) => {
          const entry = outbox[id];
          if (!entry) return;
          if (JSON.stringify(entry.value) === JSON.stringify(value)) {
            // done with this value
            delete outbox[id];
          } else if (result === 'saved') {
            // a newer value is waiting: the server now holds the one just written, so that is what
            // the newer change is based on (replay must not mistake this write for an outside change)
            entry.base = value;
          }
        });
      }
      this.inFlight.delete(key);
      this.changesSubject.next(key);
    }
  }

  private async writeWithRetry(key: string, value: unknown): Promise<WriteResult> {
    for (let attempt = 0; ; attempt++) {
      // a newer value for this key supersedes the one being retried
      if (this.pending.has(key)) return 'superseded';

      try {
        await this.writer.set(key, value);
        return 'saved';
      } catch (error) {
        if (!isRetryable(error)) return 'rejected';
        if (attempt >= MAX_RETRIES) return 'exhausted';
        await sleep(Math.min(BASE_BACKOFF_MS * 2 ** attempt, MAX_BACKOFF_MS));
      }
    }
  }
}
