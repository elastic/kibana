/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EndpointExtractor } from '../extractors';

const textOf = (html: string): string =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .trim();

const cellsOf = (row: string, tag: 'td' | 'th'): string[] =>
  [...row.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'gi'))].map(([, cell]) =>
    textOf(cell)
  );

/** The name an option of a connector's `endpoints.json` gives each national cloud of Microsoft Graph. */
const cloudKey = (name: string): string | undefined => {
  if (/\bL4\b|GCC High/i.test(name)) return 'usGovL4';
  if (/\bL5\b|DOD/i.test(name)) return 'usGovL5';
  if (/china/i.test(name)) return 'china';
  if (/global/i.test(name)) return 'global';
  return undefined;
};

/**
 * The Microsoft Graph "national cloud deployments" page: a table with the cloud in its first
 * column and the Graph endpoint in the column headed "Microsoft Graph". Hosts are named global,
 * usGovL4, usGovL5 and china.
 */
export const microsoftGraphDeploymentsHtml: EndpointExtractor = (html) => {
  const tables = [...html.matchAll(/<table\b[\s\S]*?<\/table>/gi)].map(([table]) => table);
  for (const table of tables) {
    const rows = [...table.matchAll(/<tr\b[\s\S]*?<\/tr>/gi)].map(([row]) => row);
    const column = cellsOf(rows[0] ?? '', 'th').findIndex((cell) =>
      /^microsoft graph$/i.test(cell)
    );
    if (column < 0) continue;
    const hosts = rows.slice(1).flatMap((row) => {
      const cells = cellsOf(row, 'td');
      const key = cloudKey(cells[0] ?? '');
      try {
        const { hostname } = new URL(cells[column] ?? '');
        return key ? [{ key, host: hostname.toLowerCase() }] : [];
      } catch {
        return [];
      }
    });
    if (hosts.length > 0) return { hosts };
  }
  return { error: 'No table with a "Microsoft Graph" column and rows was found on the page.' };
};
