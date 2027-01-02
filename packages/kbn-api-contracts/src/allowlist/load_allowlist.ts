/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { createFailError } from '@kbn/dev-cli-errors';
import { hasLocationSource } from '../diff/parse_oasdiff';

export interface AllowlistEntry {
  path: string;
  method: string;
  reason: string;
  approvedBy: string;
  prUrl: string;
  expiresAt?: string;
  oasdiffId?: string;
  source?: string;
}

export interface Allowlist {
  description?: string;
  entries: AllowlistEntry[];
}

const PR_URL_PREFIX = 'https://github.com/elastic/kibana/pull/';

export const PR_URL_FORM = `${PR_URL_PREFIX}<number>`;

const isKibanaPrUrl = (value: unknown): boolean => {
  if (typeof value !== 'string' || !value.startsWith(PR_URL_PREFIX)) {
    return false;
  }
  const number = value.slice(PR_URL_PREFIX.length);
  return number.length > 0 && [...number].every((char) => '0123456789'.includes(char));
};

const getDefaultAllowlistPath = (): string => resolve(dirname(__dirname), '..', 'allowlist.json');

export const loadAllowlist = (allowlistPath?: string): Allowlist => {
  const filePath = allowlistPath ?? getDefaultAllowlistPath();

  if (!existsSync(filePath)) {
    return { entries: [] };
  }

  const content = readFileSync(filePath, 'utf-8');
  const parsed = JSON.parse(content) as Allowlist;

  const unmatchable = parsed.entries.filter(
    ({ oasdiffId, source }) => source && oasdiffId && !hasLocationSource(oasdiffId)
  );
  if (unmatchable.length > 0) {
    const list = unmatchable
      .map(({ method, path, oasdiffId }) => `${method.toUpperCase()} ${path} (${oasdiffId})`)
      .join(', ');
    throw createFailError(
      `Allowlist entries can't scope oasdiff rules by "source", because oasdiff reports the spec file path there. ` +
        `Remove "source" from: ${list}. "source" only applies to kbn: rules.`
    );
  }

  const withoutPrUrl = parsed.entries.filter(({ prUrl }) => !isKibanaPrUrl(prUrl));
  if (withoutPrUrl.length > 0) {
    const list = withoutPrUrl
      .map(
        ({ method, path, oasdiffId }) =>
          `${method.toUpperCase()} ${path}${oasdiffId ? ` (${oasdiffId})` : ''}`
      )
      .join(', ');
    throw createFailError(
      `Allowlist entries need a "prUrl" like ${PR_URL_FORM}, ` +
        `set to the PR that adds the entry. Fix it on: ${list}.`
    );
  }

  const activeEntries = parsed.entries.filter((entry) => {
    if (entry.expiresAt) {
      const expirationDate = new Date(entry.expiresAt);
      return expirationDate > new Date();
    }
    return true;
  });

  return {
    ...parsed,
    entries: activeEntries,
  };
};

export const isAllowlisted = (
  allowlist: Allowlist,
  path: string,
  method: string,
  oasdiffId?: string,
  source?: string
): boolean => {
  const normalizedMethod = method.toLowerCase();
  return allowlist.entries.some((entry) => {
    if (entry.path !== path || entry.method.toLowerCase() !== normalizedMethod) {
      return false;
    }
    if (entry.oasdiffId && entry.oasdiffId !== oasdiffId) {
      return false;
    }
    if (entry.source && entry.source !== source) {
      return false;
    }
    return true;
  });
};
