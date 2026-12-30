/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getInvalidBatchMessage } from '../error_messages';
import { EngineHttpError } from './engine_http_error';

export class EvidencePlanMismatchError extends EngineHttpError {
  constructor() {
    super(getInvalidBatchMessage({ reason: 'The evidence plan no longer matches its input' }), 400);
  }
}
