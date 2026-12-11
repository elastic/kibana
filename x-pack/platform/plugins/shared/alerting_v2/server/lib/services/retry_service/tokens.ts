/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createToken } from '@kbn/core-di';
import type { IRetryService } from './types';

/** Retries with the short budget for Elasticsearch calls a request or a task run waits on. */
export const RetryServiceToken = createToken<IRetryService>('alerting_v2.RetryService');

/** Retries with the long budget for resource initialization at startup. */
export const StartupRetryServiceToken = createToken<IRetryService>(
  'alerting_v2.StartupRetryService'
);
