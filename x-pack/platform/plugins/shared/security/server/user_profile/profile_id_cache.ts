/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHmac, randomBytes } from 'crypto';
import { LRUCache } from 'lru-cache';

/**
 * The limits of a {@link ProfileIdCache}.
 */
export interface ProfileIdCacheOptions {
  /** The most credentials the cache holds. When it is full, the least recently used one goes. */
  max: number;
  /** How long a profile ID is kept, in milliseconds, counted from the start of its lookup. */
  ttl: number;
}

/**
 * How {@link ProfileIdCache.resolve} gets and checks a profile ID.
 */
export interface ProfileIdCacheResolveParams {
  /**
   * Asks Elasticsearch for the profile ID of the credential. Elasticsearch checks the credential
   * when it answers.
   */
  lookup: () => Promise<string | undefined>;
  /**
   * Asks Elasticsearch whether the credential still authenticates, and throws when it does not.
   * Give it for a request whose credential nothing else checked, such as a fake request. It runs
   * only when the answer comes from the cache, because a lookup checks the credential itself.
   */
  authenticate?: () => Promise<unknown>;
}

/**
 * Keeps the profile IDs that Elasticsearch resolved for credentials, so that requests with the same
 * credential do not ask again. It tells who a credential belongs to, not that the credential is
 * still valid.
 *
 * The cache keeps lookups, not only their results. Requests that bring a new credential at the same
 * time share one lookup. A lookup that fails, or that finds no profile ID, is not kept.
 */
export class ProfileIdCache {
  // Each key is an HMAC of the credential, with an HMAC key that exists only in this process. So
  // the cache never holds a credential, and a copy of the cache keys does not let anyone test
  // guesses for a password.
  readonly #hmacKey = randomBytes(32);
  readonly #lookups: LRUCache<string, Promise<string | undefined>>;

  /**
   * @param options The size and time limits of the cache.
   */
  constructor({ max, ttl }: ProfileIdCacheOptions) {
    this.#lookups = new LRUCache({ max, ttl });
  }

  /**
   * Returns the profile ID of a credential from the cache, or looks it up and keeps the result.
   * @param credential The credential from the `Authorization` header, without its scheme.
   * @param params How to get the profile ID, and how to check a credential that nothing else
   *   checked.
   * @returns The profile ID, or `undefined` when the lookup finds none.
   * @throws What `lookup` or `authenticate` throws. When `authenticate` throws, the cache also
   *   drops the credential.
   */
  async resolve(
    credential: string,
    { lookup, authenticate }: ProfileIdCacheResolveParams
  ): Promise<string | undefined> {
    const cacheKey = createHmac('sha256', this.#hmacKey).update(credential).digest('base64url');

    const cached = this.#lookups.get(cacheKey);
    if (cached) {
      if (authenticate) {
        try {
          await authenticate();
        } catch (error) {
          this.#drop(cacheKey, cached);
          throw error;
        }
      }
      return cached;
    }

    const pending = lookup();
    this.#lookups.set(cacheKey, pending);
    pending.then(
      // Elasticsearch can find a profile later, for example after the owner of an API key logs in.
      (profileId) => profileId === undefined && this.#drop(cacheKey, pending),
      // A failed lookup says nothing about the credential.
      () => this.#drop(cacheKey, pending)
    );
    return pending;
  }

  #drop(cacheKey: string, lookup: Promise<string | undefined>) {
    // A newer lookup can replace this one while it runs. The newer lookup stays.
    if (this.#lookups.peek(cacheKey) === lookup) {
      this.#lookups.delete(cacheKey);
    }
  }
}
