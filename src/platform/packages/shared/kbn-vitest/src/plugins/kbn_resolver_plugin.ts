/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'node:fs';
import Path from 'node:path';

import type { Plugin } from 'vite';
import { REPO_ROOT } from '@kbn/repo-info';
import { readPackageMap } from '@kbn/repo-packages';

const RESOLVE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.js', '.mjs', '.cjs', '.json'];
const APM_AGENT_MOCK_PATH = Path.resolve(__dirname, '../mocks/apm_agent_mock.ts');

let cachedPackageMap: Map<string, string> | undefined;

/** Returns the cached `@kbn/*` package map loaded from `package-map.json`. */
export const getKbnPackageMap = (): Map<string, string> => {
  if (!cachedPackageMap) {
    cachedPackageMap = readPackageMap();
  }
  return cachedPackageMap;
};

/** Splits a module specifier into its path portion and raw query string (if any). */
export const splitQuery = (source: string): [string, string] => {
  const queryIndex = source.indexOf('?');
  if (queryIndex === -1) {
    return [source, ''];
  }
  return [source.slice(0, queryIndex), source.slice(queryIndex)];
};

const isExistingFile = (filePath: string): boolean => {
  try {
    return Fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
};

const isExistingDirectory = (dirPath: string): boolean => {
  try {
    return Fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
};

const resolveFileWithExtensions = (candidate: string): string | undefined => {
  if (isExistingFile(candidate)) {
    return candidate;
  }

  for (const ext of RESOLVE_EXTENSIONS) {
    const withExt = `${candidate}${ext}`;
    if (isExistingFile(withExt)) {
      return withExt;
    }
  }

  return undefined;
};

const resolveDirectoryEntry = (dirPath: string): string | undefined => {
  const pkgJsonPath = Path.join(dirPath, 'package.json');
  if (isExistingFile(pkgJsonPath)) {
    try {
      const pkg = JSON.parse(Fs.readFileSync(pkgJsonPath, 'utf8')) as {
        main?: unknown;
      };
      if (typeof pkg.main === 'string') {
        const resolvedMain = resolveFileWithExtensions(Path.resolve(dirPath, pkg.main));
        if (resolvedMain) {
          return resolvedMain;
        }
      }
    } catch {
      // Fall back to index probing below when package.json is unreadable.
    }
  }

  for (const ext of RESOLVE_EXTENSIONS) {
    const indexCandidate = Path.join(dirPath, `index${ext}`);
    if (isExistingFile(indexCandidate)) {
      return indexCandidate;
    }
  }

  return undefined;
};

/** Resolves a filesystem path (file, extensionless file, or directory index). */
export const resolveFilesystemTarget = (basePath: string): string | undefined => {
  const direct = resolveFileWithExtensions(basePath);
  if (direct) {
    return direct;
  }

  if (isExistingDirectory(basePath)) {
    return resolveDirectoryEntry(basePath);
  }

  return undefined;
};

/** Resolves a `@kbn/*` import specifier to its absolute source path using `package-map.json`. */
export const resolveKbnPackageImport = (
  specifier: string,
  pkgMap: Map<string, string> = getKbnPackageMap()
): string | undefined => {
  if (!specifier.startsWith('@kbn/')) {
    return undefined;
  }

  const [cleanSpecifier, query] = splitQuery(specifier);
  const [, id, ...subpath] = cleanSpecifier.split('/');
  if (!id) {
    return undefined;
  }

  const pkgId = `@kbn/${id}`;
  const pkgRelDir = pkgMap.get(pkgId);
  if (!pkgRelDir) {
    throw new Error(
      `unable to resolve pkg import, pkg '${pkgId}' is not in the pkg map. Do you need to bootstrap?`
    );
  }

  const targetBase = Path.resolve(REPO_ROOT, pkgRelDir, ...subpath);
  const resolved = resolveFilesystemTarget(targetBase);
  if (!resolved) {
    return undefined;
  }

  return query ? `${resolved}${query}` : resolved;
};

/**
 * Vite plugin providing O(1) `@kbn/*` package resolution via `package-map.json`
 * and mocking `elastic-apm-node` while leaving third-party `node_modules` to
 * native ESM resolution.
 */
export const kbnResolverPlugin = (): Plugin => {
  const pkgMap = getKbnPackageMap();

  return {
    name: 'kbn:resolver',
    enforce: 'pre',

    resolveId(source) {
      const [cleanSource] = splitQuery(source);

      if (cleanSource === 'elastic-apm-node') {
        return APM_AGENT_MOCK_PATH;
      }

      if (cleanSource.startsWith('@kbn/')) {
        return resolveKbnPackageImport(source, pkgMap) ?? null;
      }

      return null;
    },
  };
};
