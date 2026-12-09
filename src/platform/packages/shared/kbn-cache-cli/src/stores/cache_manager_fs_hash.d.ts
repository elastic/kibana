/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

declare module 'cache-manager-fs-hash' {
  interface DiskStoreOptions {
    path?: string;
    ttl?: number;
    zip?: boolean;
    subdirs?: boolean;
    hash?: boolean;
  }

  export class DiskStore {
    constructor(options?: DiskStoreOptions);
    get(key: string): Promise<unknown>;
    mget(...keys: string[]): Promise<unknown[]>;
    set(key: string, value: unknown, ttl?: number): Promise<void>;
    mset(...keyValuesAndTtl: unknown[]): Promise<void>;
    del(key: string): Promise<void>;
    mdel(...keys: string[]): Promise<void>;
    ttl(key: string): Promise<number>;
    keys(): Promise<string[]>;
    reset(): Promise<void>;
  }
}
