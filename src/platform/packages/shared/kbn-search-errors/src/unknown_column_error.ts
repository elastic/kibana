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

/** An ES|QL search that failed because its query uses columns that Elasticsearch can't find. */
export class UnknownColumnError extends EsError {
  constructor(
    err: IEsError,
    message: string,
    openInInspector: () => void,
    /** The missing columns, in the order Elasticsearch names them, without duplicates. */
    public readonly columnNames: readonly string[]
  ) {
    super(err, message, openInInspector);
  }
}
