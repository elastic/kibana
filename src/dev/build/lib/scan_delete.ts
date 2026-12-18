/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'path';
import Fsp from 'fs/promises';

import { asyncForEachWithLimit } from '@kbn/std';
import type { MatchOptions } from '@kbn/picomatcher';
import { makeMatcher } from '@kbn/picomatcher';
import { assertAbsolute } from './fs';

interface Options {
  /**
   * array of micromatch patterns, all relative paths within `directory`
   * will be checked against these patterns. If any matches (and none of
   * the negative patterns match) then that directory/file will be deleted
   * recursively.
   */
  match: string[];

  /**
   * Options for customizing how match patterns are applied (see micromatch docs)
   */
  matchOptions?: MatchOptions;

  /**
   * Relative directory paths under `directory` to skip without descending into.
   */
  skipDirs?: readonly string[];

  /**
   * optional concurrency to run deletes, defaults to 128
   */
  concurrency?: number;
}

const READDIR_CONCURRENCY = 64;
const SIMPLE_EXT_RE = /^\*\*\/\*\.([a-zA-Z0-9_-]+)$/;
const SIMPLE_NAME_RE = /^\*\*\/([a-zA-Z0-9_.-]+)$/;

// Collapse `**/name` and `**/*.ext` patterns into brace groups so picomatch compiles
// a handful of regexes instead of testing ~100 separate regexes against every path.
function compactMatchPatterns(patterns: readonly string[]): string[] {
  const exactNames: string[] = [];
  const exts: string[] = [];
  const other: string[] = [];

  for (const pattern of patterns) {
    if (pattern.startsWith('!')) {
      other.push(pattern);
      continue;
    }
    const extMatch = SIMPLE_EXT_RE.exec(pattern);
    if (extMatch) {
      exts.push(extMatch[1]);
      continue;
    }
    const nameMatch = SIMPLE_NAME_RE.exec(pattern);
    if (nameMatch) {
      exactNames.push(nameMatch[1]);
      continue;
    }
    other.push(pattern);
  }

  if (exactNames.length === 1) {
    other.push(`**/${exactNames[0]}`);
  } else if (exactNames.length > 1) {
    other.push(`**/{${exactNames.join(',')}}`);
  }

  if (exts.length === 1) {
    other.push(`**/*.${exts[0]}`);
  } else if (exts.length > 1) {
    other.push(`**/*.{${exts.join(',')}}`);
  }

  return other;
}

/**
 * Scan the files in a directory and delete the directories/files that
 * are matched by an array of regular expressions.
 *
 * @param directory the directory to scan and find files/folders that should be deleted
 */
export async function scanDelete(directory: string, options: Options) {
  assertAbsolute(directory);
  const matcher = makeMatcher(compactMatchPatterns(options.match), options.matchOptions);
  const skipDirs = new Set(options.skipDirs ?? []);

  const pathsToDelete: string[] = [];
  const pendingDirs: Array<{ abs: string; rel: string }> = [{ abs: directory, rel: '' }];

  const scanDir = async (dir: { abs: string; rel: string }) => {
    const entries = await Fsp.readdir(dir.abs, { withFileTypes: true });
    for (const ent of entries) {
      const abs = Path.join(dir.abs, ent.name);
      const rel = dir.rel ? `${dir.rel}/${ent.name}` : ent.name;
      if (ent.isDirectory() && skipDirs.has(rel)) {
        continue;
      }
      if (matcher(rel)) {
        pathsToDelete.push(abs);
      } else if (ent.isDirectory()) {
        pendingDirs.push({ abs, rel });
      }
    }
  };

  // Drain directory queue with bounded concurrency to avoid EMFILE on large trees.
  while (pendingDirs.length > 0) {
    const batch = pendingDirs.splice(0, pendingDirs.length);
    await asyncForEachWithLimit(batch, READDIR_CONCURRENCY, scanDir);
  }

  await asyncForEachWithLimit(
    pathsToDelete,
    options.concurrency ?? 128,
    async (path) => await Fsp.rm(path, { recursive: true, maxRetries: 1 })
  );

  return pathsToDelete.length;
}
