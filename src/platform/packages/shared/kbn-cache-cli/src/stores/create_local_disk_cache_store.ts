/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
import type { Keyv } from 'keyv';
import { createDiskCacheStore } from './create_disk_cache_store';

export interface LocalDiskCacheOptions {
  dir: string;
  ttl?: number;
}

export function createLocalDirDiskCacheStore(opts: LocalDiskCacheOptions): Keyv {
  return createDiskCacheStore({ path: Path.join(REPO_ROOT, 'data', opts.dir), ttl: opts.ttl });
}
