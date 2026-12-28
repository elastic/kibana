/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { stableStringify } from '@kbn/std';
import type { StreamsUnit } from '@kbn/streams-schema';

/** Content revision of the authored unit. Layout, secrets and write bookkeeping are not part of it. */
export const getUnitRevision = (unit: StreamsUnit.Configuration): string =>
  createHash('sha256').update(stableStringify(unit), 'utf8').digest('hex');
