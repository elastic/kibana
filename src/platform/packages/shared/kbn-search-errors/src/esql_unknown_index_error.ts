/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IEsError } from './types';
import { EsError } from './es_error';

/** An ES|QL query that failed because some of its data sources do not exist. */
export class EsqlUnknownIndexError extends EsError {
  constructor(
    err: IEsError,
    message: string,
    openInInspector: () => void,
    /** The missing data sources, in the order Elasticsearch names them, without duplicates. */
    public readonly indexNames: readonly string[]
  ) {
    super(err, message, openInInspector);
  }
}
