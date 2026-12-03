/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { UserSettingsWriteQueue } from './write_queue';

const OUTBOX_STORAGE_KEY = 'securitySolution.userSettings.outbox';

const httpError = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), { body: { statusCode: status } });

interface StoredEntry {
  key: string;
  value?: unknown;
  base?: unknown;
  user?: string;
}

/** The stored outbox by setting key (entries are stored under space + key). */
const readOutbox = (): Record<string, StoredEntry> =>
  Object.fromEntries(
    Object.values(
      JSON.parse(window.sessionStorage.getItem(OUTBOX_STORAGE_KEY) ?? '{}') as Record<
        string,
        StoredEntry
      >
    ).map((entry) => [entry.key, entry])
  );

const seedOutbox = (outbox: Record<string, { context: string } & Record<string, unknown>>) =>
  window.sessionStorage.setItem(
    OUTBOX_STORAGE_KEY,
    JSON.stringify(
      Object.fromEntries(
        Object.entries(outbox).map(([key, entry]) => [
          `${entry.context}\u0000${key}`,
          { key, ...entry },
        ])
      )
    )
  );

describe('UserSettingsWriteQueue', () => {
  let set: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    window.sessionStorage.clear();
    set = jest.fn(async (_key: string, value: unknown) => value);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('debounces, keeping only the latest value per key', async () => {
    const queue = new UserSettingsWriteQueue({ set });

    queue.enqueue('a', 1);
    queue.enqueue('a', 2);
    queue.enqueue('a', 3);
    expect(set).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1000);

    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith('a', 3);
  });

  it('exposes pending and in flight values until the write is confirmed', async () => {
    let resolveWrite: () => void = () => {};
    set.mockImplementationOnce(() => new Promise<void>((resolve) => (resolveWrite = resolve)));
    const queue = new UserSettingsWriteQueue({ set });

    queue.enqueue('a', 'new');
    expect(queue.getPending('a')).toBe('new');

    await jest.advanceTimersByTimeAsync(1000);
    expect(queue.getPending('a')).toBe('new');
    expect(queue.getUnsaved()).toEqual([['a', 'new']]);

    resolveWrite();
    await jest.advanceTimersByTimeAsync(0);
    expect(queue.getPending('a')).toBeUndefined();
    expect(queue.getUnsaved()).toEqual([]);
  });

  it('sends one request at a time', async () => {
    let active = 0;
    let maxActive = 0;
    set.mockImplementation(async (_key: string, value: unknown) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 50));
      active--;
      return value;
    });
    const queue = new UserSettingsWriteQueue({ set });

    queue.enqueue('a', 1);
    queue.enqueue('b', 2);
    queue.enqueue('c', 3);
    await jest.advanceTimersByTimeAsync(1000 + 3 * 50);

    expect(set).toHaveBeenCalledTimes(3);
    expect(maxActive).toBe(1);
  });

  it('retries on a version conflict and then succeeds', async () => {
    set.mockRejectedValueOnce(httpError(409));
    const queue = new UserSettingsWriteQueue({ set });

    queue.enqueue('a', 1);
    await jest.advanceTimersByTimeAsync(1000 + 500);

    expect(set).toHaveBeenCalledTimes(2);
    expect(queue.getPending('a')).toBeUndefined();
  });

  it('does not retry a rejected value', async () => {
    set.mockRejectedValue(httpError(400));
    const queue = new UserSettingsWriteQueue({ set });

    queue.enqueue('a', 1);
    await jest.advanceTimersByTimeAsync(60000);

    expect(set).toHaveBeenCalledTimes(1);
    expect(readOutbox()).toEqual({});
  });

  describe('onSaved', () => {
    it('runs once the server confirmed the value', async () => {
      const onSaved = jest.fn();
      const queue = new UserSettingsWriteQueue({ set });

      queue.enqueue('a', 1, onSaved);
      expect(onSaved).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(1000);
      expect(onSaved).toHaveBeenCalledTimes(1);
    });

    it('does not run when the write is dropped', async () => {
      set.mockRejectedValue(httpError(503));
      const onSaved = jest.fn();
      const queue = new UserSettingsWriteQueue({ set });

      queue.enqueue('a', 1, onSaved);
      await jest.advanceTimersByTimeAsync(120000);

      expect(onSaved).not.toHaveBeenCalled();
    });
  });

  describe('outbox', () => {
    it('stores a value synchronously and removes it once the server confirms it', async () => {
      const queue = new UserSettingsWriteQueue({ set });

      queue.enqueue('a', { columns: ['x'] });
      expect(readOutbox().a.value).toEqual({ columns: ['x'] });

      await jest.advanceTimersByTimeAsync(1000);
      expect(readOutbox()).toEqual({});
    });

    it('keeps the value when retries run out', async () => {
      set.mockRejectedValue(httpError(503));
      const queue = new UserSettingsWriteQueue({ set });

      queue.enqueue('a', 1);
      await jest.advanceTimersByTimeAsync(120000);

      expect(readOutbox().a.value).toBe(1);
    });

    it('lets a new queue (a reloaded page) read and write what the old page left unsaved', async () => {
      // what the old page left behind when it stopped before its write went out
      seedOutbox({ a: { value: 'unsaved', context: '', at: Date.now() } });

      const reloaded = new UserSettingsWriteQueue({ set });
      reloaded.replayOutbox();
      expect(reloaded.getPending('a')).toBe('unsaved');

      await jest.advanceTimersByTimeAsync(1000);
      expect(set).toHaveBeenCalledWith('a', 'unsaved');
      expect(readOutbox()).toEqual({});
    });

    it('ignores and removes expired entries', () => {
      window.sessionStorage.setItem(
        OUTBOX_STORAGE_KEY,
        JSON.stringify({ old: { value: 1, at: Date.now() - 10 * 60 * 1000 } })
      );
      const queue = new UserSettingsWriteQueue({ set });

      queue.replayOutbox();

      expect(queue.getPending('old')).toBeUndefined();
      expect(readOutbox()).toEqual({});
    });

    it('does not override a value enqueued before the replay', () => {
      const queue = new UserSettingsWriteQueue({ set });

      queue.enqueue('a', 'newer');
      // a stale entry appears after the newer value was enqueued
      seedOutbox({ a: { value: 'old', context: '', at: Date.now() } });
      queue.replayOutbox();

      expect(queue.getPending('a')).toBe('newer');
    });

    it('does not replay an entry written in another space', () => {
      seedOutbox({ a: { value: 1, context: '/s/space-a', at: Date.now() } });
      const queue = new UserSettingsWriteQueue({ set }, '/s/space-b');

      queue.replayOutbox();

      expect(queue.getPending('a')).toBeUndefined();
      // left for the page that wrote it
      expect(readOutbox().a.value).toBe(1);
    });

    it('does not replay over a server value that changed since', () => {
      seedOutbox({ a: { value: 'mine', base: 'old', context: '', at: Date.now() } });
      const queue = new UserSettingsWriteQueue({ set, peek: () => 'changed elsewhere' });

      queue.replayOutbox();

      expect(queue.getPending('a')).toBeUndefined();
      expect(readOutbox()).toEqual({});
    });

    it('replays when the server still holds the value the change was based on', () => {
      seedOutbox({ a: { value: 'mine', base: 'old', context: '', at: Date.now() } });
      const queue = new UserSettingsWriteQueue({ set, peek: () => 'old' });

      queue.replayOutbox();

      expect(queue.getPending('a')).toBe('mine');
    });

    it('drops replayed values left by another user once the current user is known', () => {
      seedOutbox({ a: { value: 1, context: '', user: 'alice', at: Date.now() } });
      const queue = new UserSettingsWriteQueue({ set });
      queue.replayOutbox();
      expect(queue.getPending('a')).toBe(1);

      queue.setUser('bob');

      expect(queue.getPending('a')).toBeUndefined();
      expect(readOutbox()).toEqual({});
    });

    it('keeps replayed values of the same user and tags untagged ones', () => {
      seedOutbox({
        a: { value: 1, context: '', user: 'alice', at: Date.now() },
        b: { value: 2, context: '', at: Date.now() },
      });
      const queue = new UserSettingsWriteQueue({ set });
      queue.replayOutbox();

      queue.setUser('alice');

      expect(queue.getPending('a')).toBe(1);
      expect(queue.getPending('b')).toBe(2);
      expect(readOutbox().b.user).toBe('alice');
    });

    it('keeps entries for the same setting in two spaces apart', () => {
      const spaceA = new UserSettingsWriteQueue({ set }, '/s/a');
      const spaceB = new UserSettingsWriteQueue({ set }, '/s/b');

      spaceA.enqueue('cols', 'in-a');
      spaceB.enqueue('cols', 'in-b');

      const stored = Object.values(
        JSON.parse(window.sessionStorage.getItem(OUTBOX_STORAGE_KEY) ?? '{}') as Record<
          string,
          { value: string }
        >
      ).map(({ value }) => value);
      expect(stored.sort()).toEqual(['in-a', 'in-b']);
    });

    it('rebases a newer unsaved value on what an earlier write put on the server', async () => {
      let finishFirstWrite: () => void = () => {};
      set.mockImplementationOnce(
        (_key: string, value: unknown) =>
          new Promise((resolve) => {
            finishFirstWrite = () => resolve(value);
          })
      );
      // the second write never finishes, so its outbox entry stays
      set.mockImplementation(() => new Promise(() => {}));
      const queue = new UserSettingsWriteQueue({ set, peek: () => 'old' });

      queue.enqueue('a', 'first');
      await jest.advanceTimersByTimeAsync(1000); // 'first' is now in flight
      queue.enqueue('a', 'second');
      expect(readOutbox().a.base).toBe('old');

      finishFirstWrite();
      await jest.advanceTimersByTimeAsync(0);

      // a reload now must not read the server's 'first' as a change made elsewhere
      expect(readOutbox().a.value).toBe('second');
      expect(readOutbox().a.base).toBe('first');
    });

    describe('when it waits for the current user', () => {
      it('sends nothing until the user is known, then drops what another user left', async () => {
        seedOutbox({
          mine: { value: 1, context: '', user: 'bob', at: Date.now() },
          theirs: { value: 2, context: '', user: 'alice', at: Date.now() },
        });
        const queue = new UserSettingsWriteQueue({ set }, '', true);
        queue.replayOutbox();

        await jest.advanceTimersByTimeAsync(5000);
        expect(set).not.toHaveBeenCalled();

        queue.setUser('bob');
        await jest.advanceTimersByTimeAsync(1000);

        expect(set).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledWith('mine', 1);
      });

      it('leaves replayed values out of the unsaved list until the user is known', () => {
        seedOutbox({ old: { value: 1, context: '', user: 'alice', at: Date.now() } });
        const queue = new UserSettingsWriteQueue({ set }, '', true);
        queue.replayOutbox();
        queue.enqueue('own', 2);

        expect(queue.getUnsaved()).toEqual([['own', 2]]);

        queue.setUser('alice');
        expect(queue.getUnsaved()).toEqual(
          expect.arrayContaining([
            ['old', 1],
            ['own', 2],
          ])
        );
      });

      it('drops replayed values but still saves its own when the user cannot be determined', async () => {
        seedOutbox({ old: { value: 1, context: '', user: 'alice', at: Date.now() } });
        const queue = new UserSettingsWriteQueue({ set }, '', true);
        queue.replayOutbox();
        queue.enqueue('own', 2);

        queue.userUnknown();
        await jest.advanceTimersByTimeAsync(1000);

        expect(queue.getPending('old')).toBeUndefined();
        expect(set).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledWith('own', 2);
      });
    });

    it('still works when sessionStorage is unavailable', async () => {
      const spy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('quota exceeded');
      });
      const queue = new UserSettingsWriteQueue({ set });

      queue.enqueue('a', 1);
      await jest.advanceTimersByTimeAsync(1000);

      expect(set).toHaveBeenCalledWith('a', 1);
      spy.mockRestore();
    });
  });
});
