/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IEsError } from './types';

// Elasticsearch only names the indices in the reason, for example "... is unauthorized for user [u]
// with effective roles [r] on indices [a,b], this action is granted by ...". System indices are
// listed separately, as "on restricted indices [...]" or "and restricted indices [...]". Names can
// contain "]", which Elasticsearch doesn't escape, but never whitespace. So each list is the run of
// non-space characters up to the last "]" before the end of the reason, ", this action", or
// " and restricted".
const UNAUTHORIZED_INDICES_PATTERN =
  /(?:on|and)(?: restricted)? indices \[(\S+)\](?=$|, this action| and restricted)/g;

export const getUnauthorizedIndexNames = (err: IEsError): readonly string[] => {
  const { type, reason } = err.attributes?.error ?? {};
  if (type !== 'security_exception' || !reason) return [];
  const names = Array.from(reason.matchAll(UNAUTHORIZED_INDICES_PATTERN), ([, list]) =>
    list.split(',')
  ).flat();

  return [...new Set(names.filter(Boolean))];
};
