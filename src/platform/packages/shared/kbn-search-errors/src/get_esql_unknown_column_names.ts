/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IEsError } from './types';

// Elasticsearch only names the missing columns in the text of the reason, one problem per line, for
// example "Found 1 problem\nline 1:51: Unknown column [hots.name], did you mean [host.name]?".
// Names can contain spaces and "]", which Elasticsearch doesn't escape, so the name runs up to the
// first "]" followed by the end of the line or the suggestion. Anchoring to the start of the line
// skips problems that only quote this text, and keeps the pattern linear.
const UNKNOWN_COLUMN_PATTERN =
  /^(?:line \d+:\d+(?: \(in view \[[^\]\n]+\]\))?: )?Unknown column \[(.+?)\](?=$|, did you mean )/gm;

const PROBLEM_COUNT_PATTERN = /^Found (\d+) problems?\n/;

/** Returns the missing columns when every problem in an ES|QL error is an "Unknown column", or an empty list otherwise. */
export const getEsqlUnknownColumnNames = (err: IEsError): readonly string[] => {
  const { type, reason } = err.attributes?.error ?? {};
  if (type !== 'verification_exception' || !reason) return [];

  const names = Array.from(reason.matchAll(UNKNOWN_COLUMN_PATTERN), ([, name]) => name);
  const problemCount = Number(reason.match(PROBLEM_COUNT_PATTERN)?.[1]);

  // A message about missing columns would hide any other problem.
  return names.length === problemCount ? [...new Set(names)] : [];
};
