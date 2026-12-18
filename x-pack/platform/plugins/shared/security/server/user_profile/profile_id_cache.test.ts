/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ProfileIdCache } from './profile_id_cache';

const createDeferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('ProfileIdCache', () => {
  let cache: ProfileIdCache;
  let lookup: jest.Mock<Promise<string | undefined>, []>;
  beforeEach(() => {
    cache = new ProfileIdCache({ max: 10, ttl: 60_000 });
    lookup = jest.fn().mockResolvedValue('u_profile');
  });

  it('keeps a resolved profile ID', async () => {
    await expect(cache.resolve('credential', { lookup })).resolves.toBe('u_profile');
    await expect(cache.resolve('credential', { lookup })).resolves.toBe('u_profile');

    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('shares one lookup between concurrent calls for the same credential', async () => {
    const profileIds = await Promise.all([
      cache.resolve('credential', { lookup }),
      cache.resolve('credential', { lookup }),
      cache.resolve('credential', { lookup }),
    ]);

    expect(profileIds).toEqual(['u_profile', 'u_profile', 'u_profile']);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('looks up each credential separately', async () => {
    lookup.mockResolvedValueOnce('u_first').mockResolvedValueOnce('u_second');

    await expect(cache.resolve('first', { lookup })).resolves.toBe('u_first');
    await expect(cache.resolve('second', { lookup })).resolves.toBe('u_second');
    await expect(cache.resolve('first', { lookup })).resolves.toBe('u_first');

    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('fails every waiting call when the lookup fails, and looks up again for the next one', async () => {
    const failure = new Error('Elasticsearch is down');
    lookup.mockRejectedValueOnce(failure);

    const [first, second] = await Promise.allSettled([
      cache.resolve('credential', { lookup }),
      cache.resolve('credential', { lookup }),
    ]);
    expect(first).toEqual({ status: 'rejected', reason: failure });
    expect(second).toEqual({ status: 'rejected', reason: failure });

    await expect(cache.resolve('credential', { lookup })).resolves.toBe('u_profile');
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('does not keep a lookup that finds no profile ID', async () => {
    lookup.mockResolvedValueOnce(undefined);

    await expect(cache.resolve('credential', { lookup })).resolves.toBeUndefined();
    await expect(cache.resolve('credential', { lookup })).resolves.toBe('u_profile');

    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('authenticates the credential only when the answer comes from the cache', async () => {
    const authenticate = jest.fn().mockResolvedValue({});

    await expect(cache.resolve('credential', { lookup, authenticate })).resolves.toBe('u_profile');
    expect(authenticate).not.toHaveBeenCalled();

    await expect(cache.resolve('credential', { lookup, authenticate })).resolves.toBe('u_profile');
    expect(authenticate).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('drops the credential and throws when it no longer authenticates', async () => {
    const failure = new Error('Unauthorized');
    const authenticate = jest.fn().mockRejectedValue(failure);
    await cache.resolve('credential', { lookup });

    await expect(cache.resolve('credential', { lookup, authenticate })).rejects.toBe(failure);
    await expect(cache.resolve('credential', { lookup })).resolves.toBe('u_profile');

    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('keeps a newer lookup when an older one for the same credential fails', async () => {
    const older = createDeferred<string | undefined>();
    lookup.mockReturnValueOnce(older.promise);
    const olderResult = cache.resolve('credential', { lookup });

    // A failed authentication drops the older lookup while it still runs, and the next call starts
    // a newer one.
    const authenticate = jest.fn().mockRejectedValue(new Error('Unauthorized'));
    await expect(cache.resolve('credential', { lookup, authenticate })).rejects.toThrow();
    await expect(cache.resolve('credential', { lookup })).resolves.toBe('u_profile');

    older.reject(new Error('Elasticsearch is down'));
    await expect(olderResult).rejects.toThrow('Elasticsearch is down');

    await expect(cache.resolve('credential', { lookup })).resolves.toBe('u_profile');
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('drops the least recently used credential when it is full', async () => {
    cache = new ProfileIdCache({ max: 2, ttl: 60_000 });

    await cache.resolve('first', { lookup });
    await cache.resolve('second', { lookup });
    await cache.resolve('third', { lookup });
    expect(lookup).toHaveBeenCalledTimes(3);

    await cache.resolve('third', { lookup });
    await cache.resolve('second', { lookup });
    expect(lookup).toHaveBeenCalledTimes(3);

    await cache.resolve('first', { lookup });
    expect(lookup).toHaveBeenCalledTimes(4);
  });

  it('looks up again once the profile ID has been kept for the time limit', async () => {
    // The cache reads the time from `performance`, and re-reads it at most once a millisecond.
    jest.useFakeTimers({ doNotFake: ['performance'] });
    const nowSpy = jest.spyOn(performance, 'now').mockReturnValue(1_000);
    const letTheCacheReadTheTimeAgain = () => jest.advanceTimersByTime(1);
    try {
      await cache.resolve('credential', { lookup });

      letTheCacheReadTheTimeAgain();
      nowSpy.mockReturnValue(1_000 + 60_000);
      await cache.resolve('credential', { lookup });
      expect(lookup).toHaveBeenCalledTimes(1);

      letTheCacheReadTheTimeAgain();
      nowSpy.mockReturnValue(1_000 + 60_001);
      await cache.resolve('credential', { lookup });
      expect(lookup).toHaveBeenCalledTimes(2);
    } finally {
      nowSpy.mockRestore();
      jest.useRealTimers();
    }
  });
});
