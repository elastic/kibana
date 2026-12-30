/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LockAcquisitionError } from '@kbn/lock-manager';

import {
  type ConcurrencyGroupLock,
  concurrencyGroupLockId,
  getConcurrencyGroupWriteRefresh,
  withConcurrencyGroupLock,
} from './concurrency_group_lock';

class FakeGroupLock implements ConcurrencyGroupLock {
  private readonly held = new Set<string>();

  async withLock<T>(lockId: string, callback: () => Promise<T>): Promise<T> {
    if (this.held.has(lockId)) {
      throw new LockAcquisitionError(`Lock "${lockId}" not acquired`);
    }
    this.held.add(lockId);
    try {
      return await callback();
    } finally {
      this.held.delete(lockId);
    }
  }
}

describe('withConcurrencyGroupLock', () => {
  it('uses one lock id per space and concurrency group', () => {
    expect(concurrencyGroupLockId('default', 'cip-race')).toBe(
      concurrencyGroupLockId('default', 'cip-race')
    );
    expect(concurrencyGroupLockId('default', 'cip-race')).not.toBe(
      concurrencyGroupLockId('other', 'cip-race')
    );
    expect(concurrencyGroupLockId('default', 'cip-race')).not.toBe(
      concurrencyGroupLockId('default', 'queue-race')
    );
  });

  it('runs the callback without a lock when the group has no key', async () => {
    const lock = new FakeGroupLock();
    const withLock = jest.spyOn(lock, 'withLock');

    await expect(withConcurrencyGroupLock(lock, 'default', null, async () => 'open')).resolves.toBe(
      'open'
    );
    expect(withLock).not.toHaveBeenCalled();
  });

  it('serializes callbacks that share a concurrency group and lets other groups proceed', async () => {
    const lock = new FakeGroupLock();
    const order: string[] = [];
    let releaseFirst: () => void = () => undefined;
    const firstHeld = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = withConcurrencyGroupLock(lock, 'default', 'group-a', async () => {
      order.push('first-enter');
      await firstHeld;
      order.push('first-leave');
    });
    const second = withConcurrencyGroupLock(lock, 'default', 'group-a', async () => {
      order.push('second-enter');
    });
    const otherGroup = withConcurrencyGroupLock(lock, 'default', 'group-b', async () => {
      order.push('other-enter');
    });

    await otherGroup;
    expect(order).toEqual(['first-enter', 'other-enter']);

    releaseFirst();
    await Promise.all([first, second]);
    expect(order).toEqual(['first-enter', 'other-enter', 'first-leave', 'second-enter']);
  });

  it('reenters a group lock already held by this async context', async () => {
    const lock = new FakeGroupLock();
    const withLock = jest.spyOn(lock, 'withLock');

    await withConcurrencyGroupLock(lock, 'default', 'group-a', async () => {
      await withConcurrencyGroupLock(lock, 'default', 'group-a', async () => undefined);
    });

    expect(withLock).toHaveBeenCalledTimes(1);
  });

  it('admits callers on one node in arrival order, with one of them polling at a time', async () => {
    const lock = new FakeGroupLock();
    const withLock = jest.spyOn(lock, 'withLock');
    const order: number[] = [];

    await Promise.all(
      [0, 1, 2, 3].map((position) =>
        withConcurrencyGroupLock(lock, 'default', 'group-a', async () => {
          await new Promise((resolve) => setImmediate(resolve));
          order.push(position);
        })
      )
    );

    expect(order).toEqual([0, 1, 2, 3]);
    expect(withLock).toHaveBeenCalledTimes(4);
  });

  it('lets the next caller in when the one before it fails', async () => {
    const lock = new FakeGroupLock();

    const first = withConcurrencyGroupLock(lock, 'default', 'group-a', async () => {
      throw new Error('admission failed');
    });
    const second = withConcurrencyGroupLock(lock, 'default', 'group-a', async () => 'admitted');

    await expect(first).rejects.toThrow('admission failed');
    await expect(second).resolves.toBe('admitted');
  });

  describe('getConcurrencyGroupWriteRefresh', () => {
    const refreshUnderLock = (lock: ConcurrencyGroupLock, options?: { contended?: boolean }) =>
      withConcurrencyGroupLock(
        lock,
        'default',
        'group-a',
        async () => getConcurrencyGroupWriteRefresh('default', 'group-a'),
        options
      );

    it('waits for the scheduled refresh when nobody else wants the group', async () => {
      await expect(refreshUnderLock(new FakeGroupLock())).resolves.toBe('wait_for');
      expect(getConcurrencyGroupWriteRefresh('default', null)).toBe('wait_for');
    });

    it('forces a refresh while another caller on this node waits', async () => {
      const lock = new FakeGroupLock();

      await expect(
        Promise.all([refreshUnderLock(lock), refreshUnderLock(lock), refreshUnderLock(lock)])
      ).resolves.toEqual([true, true, 'wait_for']);
    });

    it('forces a refresh when the caller needs the lock again', async () => {
      await expect(refreshUnderLock(new FakeGroupLock(), { contended: true })).resolves.toBe(true);
    });

    it('forces a refresh after waiting for a holder on another node', async () => {
      const held = jest
        .fn()
        .mockRejectedValueOnce(new LockAcquisitionError('held'))
        .mockImplementation((_lockId: string, callback: () => Promise<unknown>) => callback());

      await expect(refreshUnderLock({ withLock: held })).resolves.toBe(true);
    });

    it('is not affected by another group', async () => {
      const lock = new FakeGroupLock();

      await expect(
        Promise.all([
          refreshUnderLock(lock),
          withConcurrencyGroupLock(lock, 'default', 'group-b', async () => undefined),
        ])
      ).resolves.toEqual(['wait_for', undefined]);
    });
  });

  describe('when acquisition fails', () => {
    const failingLock = (failures: number): ConcurrencyGroupLock => {
      let attempts = 0;
      return {
        async withLock(_lockId, callback) {
          attempts += 1;
          if (attempts <= failures) {
            throw new LockAcquisitionError('held');
          }
          return callback();
        },
      };
    };

    afterEach(() => {
      jest.useRealTimers();
    });

    it('runs the callback when a later attempt acquires the lock', async () => {
      jest.useFakeTimers();
      const lock = failingLock(1);

      const pending = withConcurrencyGroupLock(lock, 'default', 'group-a', async () => 'admitted');
      await jest.advanceTimersByTimeAsync(25);

      await expect(pending).resolves.toBe('admitted');
    });

    it('stops waiting at the end of the lock wait budget', async () => {
      jest.useFakeTimers();
      const lock = failingLock(Number.POSITIVE_INFINITY);

      const pending = withConcurrencyGroupLock(lock, 'default', 'group-a', async () => 'admitted');
      const assertion = expect(pending).rejects.toBeInstanceOf(LockAcquisitionError);
      await jest.advanceTimersByTimeAsync(91_000);

      await assertion;
    });

    it('stops waiting behind a caller on this node at the end of the lock wait budget', async () => {
      jest.useFakeTimers();
      const lock = new FakeGroupLock();
      let release: () => void = () => undefined;
      const holder = withConcurrencyGroupLock(
        lock,
        'default',
        'group-a',
        () => new Promise<void>((resolve) => (release = resolve))
      );

      const waiting = withConcurrencyGroupLock(lock, 'default', 'group-a', async () => 'admitted');
      const assertion = expect(waiting).rejects.toBeInstanceOf(LockAcquisitionError);
      await jest.advanceTimersByTimeAsync(91_000);
      await assertion;

      // The group still works once the holder is done.
      const later = withConcurrencyGroupLock(lock, 'default', 'group-a', async () => 'admitted');
      release();
      await holder;
      await expect(later).resolves.toBe('admitted');
    });

    it('does not retry an error that is not a lock acquisition failure', async () => {
      let attempts = 0;
      const lock: ConcurrencyGroupLock = {
        async withLock() {
          attempts += 1;
          throw new Error('elasticsearch unavailable');
        },
      };

      await expect(
        withConcurrencyGroupLock(lock, 'default', 'group-a', async () => 'admitted')
      ).rejects.toThrow('elasticsearch unavailable');
      expect(attempts).toBe(1);
    });
  });
});
