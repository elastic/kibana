/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { stableStringify } from '@kbn/std';

type ConnectionNodeIdentity = { serviceName: string } | { dependencyName: string };

/** Returns a per-request ID used to join connection stats for the same service or dependency. */
export const getConnectionNodeId = (identity: ConnectionNodeIdentity): string =>
  createHash('sha256').update(stableStringify(identity)).digest('hex');
