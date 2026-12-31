/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import type { IEsError } from './types';
import { EsError } from './es_error';

// Elasticsearch only names the breaker in the text of the reason, for example
// "[request] Data too large, data for [...] would be [...]". Limits that are not about memory,
// such as the script compilation rate, share the error type but not this format.
const BREAKER_NAME_PATTERN = /\[(\w+)\] Data too large/;

/** A search whose failures were all circuit breakers. */
export class CircuitBreakerError extends EsError {
  /**
   * The breakers that stopped the search, such as `request` or `parent`, without duplicates.
   * A failure whose breaker Elasticsearch does not name is listed as undefined.
   */
  public readonly breakerNames: ReadonlyArray<string | undefined>;

  constructor(
    err: IEsError,
    message: string,
    openInInspector: () => void,
    breakerCauses: readonly estypes.ErrorCause[]
  ) {
    super(err, message, openInInspector);
    this.breakerNames = [
      ...new Set(breakerCauses.map(({ reason }) => reason?.match(BREAKER_NAME_PATTERN)?.[1])),
    ];
  }
}
