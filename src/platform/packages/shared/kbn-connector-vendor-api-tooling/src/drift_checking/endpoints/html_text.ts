/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const ENTITIES: Readonly<Record<string, string>> = {
  '&lt;': '<',
  '&gt;': '>',
  '&nbsp;': ' ',
  '&amp;': '&',
};

/** Decodes each entity once, so `&amp;lt;` stays `&lt;`. */
const decodeEntities = (text: string): string =>
  text.replace(/&(?:lt|gt|nbsp|amp);/g, (entity) => ENTITIES[entity]);

export const textOf = (html: string): string => decodeEntities(html.replace(/<[^>]*>/g, '')).trim();

export const cellsOf = (row: string, tag: 'td' | 'th'): string[] =>
  [...row.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'gi'))].map(([, cell]) =>
    textOf(cell)
  );
