/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { resolveWorkerRunVerdictStepCommonDefinition } from '../../../common/step_types/resolve_worker_run_verdict';
import { resolveWorkerRunVerdict } from './resolve_worker_run_verdict';

export const getResolveWorkerRunVerdictStepDefinition = () =>
  createServerStepDefinition({
    ...resolveWorkerRunVerdictStepCommonDefinition,
    handler: async (context) => ({ output: resolveWorkerRunVerdict(context.input) }),
  });
