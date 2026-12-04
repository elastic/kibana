/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getFormattedError } from '../../../../../util/errors';

export class CanvasDiscardError extends Error {
  constructor(
    /** The PUT got no answer from Kibana, so the server may have deleted the sources. */
    public readonly mayHaveLanded: boolean,
    options: ErrorOptions
  ) {
    super(getFormattedError(options.cause).message, options);
  }
}
