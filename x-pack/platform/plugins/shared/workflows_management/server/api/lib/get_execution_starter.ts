/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsWorkflowExecution } from '@kbn/workflows';

/** Only legacy executions used createdBy for the starter; a schedule needs no user. */
export const getExecutionStarter = ({
  executedBy,
  triggeredBy,
  effectiveIdentity,
  createdBy,
}: EsWorkflowExecution): string | undefined =>
  executedBy ?? (triggeredBy === 'scheduled' || effectiveIdentity ? undefined : createdBy);
