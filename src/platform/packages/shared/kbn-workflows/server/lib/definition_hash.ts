/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createSHA256Hash } from '@kbn/crypto';

/**
 * Hashes the exact yaml a scheduled workflow task was created or refreshed for. The scheduler stores
 * it in the task params, and the scheduled runner recomputes it from the yaml it loads, so a task only
 * runs the definition it was created for.
 */
export const computeDefinitionHash = (yaml: string): string => createSHA256Hash(yaml);
