/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IEsError } from './types';

// Elasticsearch only names the missing data sources in the text of the reason, with every source of
// one FROM in a single bracket, for example "Unknown index [logs-a,logs-b]". Sources missing from
// other commands, such as LOOKUP JOIN, are listed one problem per line, for example
// "Found 1 problem\nline 1:44: Unknown index [lookup-hosts]". Names can contain "]", which
// Elasticsearch doesn't escape, but never whitespace. So the list is the run of non-space characters
// up to the last "]" followed by the end of the line, the ";" between clusters, or
// " referenced by view [" / " referenced by views [". Matching "\S" instead of "." also keeps the
// pattern linear, because a match can no longer run past the next "Unknown index [".
const UNKNOWN_INDEX_PATTERN = /Unknown index \[(\S+)\](?=$|;| referenced by views? \[)/gm;

/** Returns the data sources named in an ES|QL or SQL "Unknown index" error, or an empty list for any other error. */
export const getEsqlUnknownIndexNames = (err: IEsError): readonly string[] => {
  const { type, reason } = err.attributes?.error ?? {};
  if (type !== 'verification_exception' || !reason) return [];

  const names = new Set<string>();
  for (const [, bracketContent] of reason.matchAll(UNKNOWN_INDEX_PATTERN)) {
    for (const name of bracketContent.split(',').map((part) => part.trim())) {
      if (name) names.add(name);
    }
  }
  return [...names];
};
