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

/** A search that failed because it names a remote cluster that is not set up. */
export class RemoteClusterNotFoundError extends EsError {
  constructor(
    err: IEsError,
    message: string,
    openInInspector: () => void,
    /** The alias of the remote cluster, as written in the query. */
    public readonly clusterName: string
  ) {
    super(err, message, openInInspector);
  }
}
