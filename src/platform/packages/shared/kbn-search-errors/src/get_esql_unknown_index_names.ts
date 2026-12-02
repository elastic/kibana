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
// "Found 1 problem\nline 1:44: Unknown index [lookup-hosts]".
const UNKNOWN_INDEX_PATTERN = /Unknown index \[([^\]]+)\]/g;

/** Returns the data sources an ES|QL query could not find, or an empty list for any other error. */
export const getEsqlUnknownIndexNames = (err: IEsError): readonly string[] => {
  const names = new Set<string>();

  for (let cause = err.attributes?.error; cause; cause = cause.caused_by) {
    if (cause.type !== 'verification_exception' || !cause.reason) continue;
    for (const [, bracketContent] of cause.reason.matchAll(UNKNOWN_INDEX_PATTERN)) {
      for (const name of bracketContent.split(',').map((part) => part.trim())) {
        if (name) names.add(name);
      }
    }
  }

  return [...names];
};
