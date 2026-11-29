/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'fs';
import { parse as parseYaml } from 'yaml';
import { set as saferLodashSet } from '@kbn/safer-lodash-set';
import { isPlainRecord } from '@kbn/migrator-preflight-server';

interface YamlEntry {
  readonly path: readonly string[];
  readonly value: unknown;
}

const ENV_REF_PATTERN = /\$\{(\w+)(:(\w+))?\}/g;

const splitKey = (rawKey: string): string[] => {
  if (rawKey.startsWith('[') && rawKey.endsWith(']')) {
    return [rawKey.slice(1, -1)];
  }
  return rawKey.split('.');
};

const getUnsplittableKey = (rawKey: string): string | undefined =>
  rawKey.startsWith('[') && rawKey.endsWith(']') ? rawKey.slice(1, -1) : undefined;

const replaceEnvVarRefs = (value: string, env: NodeJS.ProcessEnv): string =>
  value.replace(
    ENV_REF_PATTERN,
    (_match, envVarName: string, _group2: string, defaultValue?: string) => {
      const resolved = env[envVarName];
      if (resolved !== undefined) {
        return resolved;
      }
      if (defaultValue !== undefined) {
        return defaultValue;
      }
      throw new Error(`Unknown environment variable referenced in config : ${envVarName}`);
    }
  );

const ensureValidObjectPath = (path: readonly string[]): void => {
  const hasUnsafe =
    path.includes('__proto__') ||
    path.some((segment, index) => segment === 'constructor' && path[index + 1] === 'prototype');
  if (hasUnsafe) {
    throw new Error(`Unsafe configuration key path: ${path.join('.')}`);
  }
};

const processEntryValue = (value: unknown, env: NodeJS.ProcessEnv): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => processEntryValue(item, env));
  }
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {};
    Object.entries(value).forEach(([subKey, subVal]) => {
      const unsplitKey = getUnsplittableKey(subKey);
      const path = unsplitKey ? [unsplitKey] : splitKey(subKey);
      ensureValidObjectPath(path);
      saferLodashSet(out, path, processEntryValue(subVal, env));
    });
    return out;
  }
  if (typeof value === 'string') {
    return replaceEnvVarRefs(value, env);
  }
  return value;
};

const listYamlEntries = (
  currentLevel: unknown,
  currentPath: readonly string[],
  env: NodeJS.ProcessEnv
): readonly YamlEntry[] => {
  if (isPlainRecord(currentLevel) && Object.keys(currentLevel).length > 0) {
    return Object.entries(currentLevel).flatMap(([subKey, subVal]) =>
      listYamlEntries(subVal, [...currentPath, ...splitKey(subKey)], env)
    );
  }
  if (currentPath.length === 0) {
    return [];
  }
  return [{ path: currentPath, value: processEntryValue(currentLevel, env) }];
};

/** Reads and merges YAML config files mirroring @kbn/config getConfigFromFiles without loading rxjs/joi. */
export const readYamlConfigFiles = (
  configFiles: readonly string[],
  env: NodeJS.ProcessEnv = process.env
): Record<string, unknown> => {
  const entries = configFiles.flatMap((filePath) => {
    const parsed: unknown = parseYaml(readFileSync(filePath, 'utf8'));
    return parsed ? listYamlEntries(parsed, [], env) : [];
  });

  const merged: Record<string, unknown> = {};
  entries.forEach((entry) => {
    ensureValidObjectPath(entry.path);
    saferLodashSet(merged, [...entry.path], entry.value);
  });
  return merged;
};

/** Deep clones plain JSON/YAML objects and arrays without sharing mutable references. */
export const deepClonePlain = <T>(value: T): T => {
  if (Array.isArray(value)) {
    return value.map((item) => deepClonePlain(item)) as unknown as T;
  }
  if (isPlainRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deepClonePlain(v)])) as T;
  }
  return value;
};

/** Deep merges source onto target replacing arrays instead of concatenating, matching serve.js mergeAndReplaceArrays. */
export const mergeWithReplaceArrays = (
  target: Record<string, unknown>,
  source: Record<string, unknown>
): Record<string, unknown> => {
  const result: Record<string, unknown> = deepClonePlain(target);

  const assignRecursive = (dest: Record<string, unknown>, src: Record<string, unknown>): void => {
    Object.entries(src).forEach(([key, srcValue]) => {
      if (srcValue === undefined) {
        return;
      }
      if (Array.isArray(srcValue)) {
        dest[key] = deepClonePlain(srcValue);
        return;
      }
      const existing = dest[key];
      if (isPlainRecord(srcValue) && isPlainRecord(existing)) {
        assignRecursive(existing, srcValue);
        return;
      }
      dest[key] = deepClonePlain(srcValue);
    });
  };

  assignRecursive(result, source);
  return result;
};

/** Deep merges source onto target matching lodash _.merge semantics used for keystore overrides. */
export const mergeKeystoreLast = (
  target: Record<string, unknown>,
  keystoreConfig: Record<string, unknown>
): Record<string, unknown> => {
  const result: Record<string, unknown> = deepClonePlain(target);

  const assignRecursive = (dest: Record<string, unknown>, src: Record<string, unknown>): void => {
    Object.entries(src).forEach(([key, srcValue]) => {
      if (srcValue === undefined) {
        return;
      }
      const existing = dest[key];
      if (Array.isArray(srcValue) && Array.isArray(existing)) {
        const mergedArray = existing.slice();
        srcValue.forEach((item, idx) => {
          if (item !== undefined) {
            mergedArray[idx] =
              isPlainRecord(item) && isPlainRecord(mergedArray[idx])
                ? mergeKeystoreLast(mergedArray[idx] as Record<string, unknown>, item)
                : deepClonePlain(item);
          }
        });
        dest[key] = mergedArray;
        return;
      }
      if (isPlainRecord(srcValue) && isPlainRecord(existing)) {
        assignRecursive(existing, srcValue);
        return;
      }
      dest[key] = deepClonePlain(srcValue);
    });
  };

  assignRecursive(result, keystoreConfig);
  return result;
};
