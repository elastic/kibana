/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { timeoutSignal } from '@kbn/std';
import { createHash } from 'crypto';
import { readFile } from 'fs/promises';
import { isAbsolute, relative, resolve, sep } from 'path';

export interface PrebuiltRulesBucketSource {
  path?: string;
  url?: string;
}

export interface BucketReader {
  /** Human readable bucket location (root path or base URL) used for logging. */
  source: string;
  /** Returns file bytes relative to the bucket root or null when the file does not exist. */
  read(relativePath: string): Promise<Buffer | null>;
}

const HTTP_TIMEOUT_MS = 30_000;

export function createBucketReader({ path, url }: PrebuiltRulesBucketSource): BucketReader {
  if (path) {
    return createFileBucketReader(path);
  }

  if (url) {
    return createHttpBucketReader(url);
  }

  throw new Error('Prebuilt rules object storage source requires either "path" or "url"');
}

export function sha256Ref(bytes: Uint8Array): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

export function objectPath(ref: string): string {
  const digest = ref.replace(/^sha256:/, '');

  return `v1/objects/sha256/${digest.slice(0, 2)}/${digest.slice(2, 4)}/${digest}`;
}

export function historyPath(ref: string): string {
  return `v1/history/${ref.replace(/^sha256:/, '')}.json`;
}

function createFileBucketReader(rootPath: string): BucketReader {
  const root = resolve(rootPath);

  return {
    source: root,
    async read(relativePath) {
      const target = resolve(root, relativePath);
      const rel = relative(root, target);

      if (rel.startsWith(`..${sep}`) || rel === '..' || isAbsolute(rel)) {
        throw new Error(`Bucket path escapes the bucket root: ${relativePath}`);
      }

      try {
        return await readFile(target);
      } catch (error) {
        if (error.code === 'ENOENT') {
          return null;
        }

        throw error;
      }
    },
  };
}

function createHttpBucketReader(baseUrl: string): BucketReader {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;

  return {
    source: base,
    async read(relativePath) {
      const deadline = timeoutSignal(HTTP_TIMEOUT_MS);
      try {
        const response = await fetch(new URL(relativePath, base), {
          signal: deadline,
        });

        if (response.status === 404) {
          return null;
        }

        if (!response.ok) {
          throw new Error(`Failed to fetch ${relativePath}: HTTP ${response.status}`);
        }

        return Buffer.from(await response.arrayBuffer());
      } finally {
        deadline.dispose();
      }
    },
  };
}
