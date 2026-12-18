/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { MAX_ENVIRONMENT_LENGTH, MAX_SERVICE_NAME_LENGTH } from './filter_lengths';

/** An application's `service.name`, as long as APM indexes it. */
export const serviceNameParam = () => z.string().min(1).max(MAX_SERVICE_NAME_LENGTH);

/** An environment filter value; all environments when left out. */
export const environmentParam = () => z.string().min(1).max(MAX_ENVIRONMENT_LENGTH);
