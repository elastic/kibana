/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeRegExp } from 'lodash';
import { oneLine } from '../lib';

/** Matches a whole name, so `db` is not found in "mongodb", nor `web` in "web-frontend". */
const wholeName = (name: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}_-])${escapeRegExp(name)}(?![\\p{L}\\p{N}_-])`, 'giu');

const EDGE_SEPARATORS = /^[\s·:–—-]+|[\s·:–—-]+$/g;

/** Prefixes the names the text does not mention: `web`, "Restarted" becomes "web · Restarted". */
export const withNames = (names: readonly string[], text: string): string => {
  const missing = names.filter((name) => !wholeName(name).test(text));
  return [missing.join(', '), text].filter(Boolean).join(' · ');
};

/** Removes the name and the separators around it: `web`, "web: P95 latency" becomes "P95 latency". */
export const withoutName = (name: string, text: string): string =>
  oneLine(text.replace(wholeName(name), ' ')).replace(EDGE_SEPARATORS, '');
