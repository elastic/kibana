/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { getEmitterWorkflowExecutionIdFromRequest } from '@kbn/workflows-extensions/server';
import { EMITTED_INVESTIGATION_STATUSES } from '../../common/workflows/triggers';
import { emitInvestigationLifecycleEvent } from '../lib/emit_investigation_lifecycle_event';
import { MAX_KEYWORD_LENGTH } from '../../common';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';
import { rethrowInvestigationClientError } from './rethrow_investigation_client_error';

export const emitLifecycleEventRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/investigations/{id}/lifecycle_events',
  options: {
    access: 'internal',
    summary: 'Emit an investigation lifecycle trigger event',
    description:
      'Called by the managed investigation workflow to emit investigation lifecycle triggers.',
  },
  security: {
    authz: {
      requiredPrivileges: ['agentBuilder:write'],
    },
  },
  params: z.object({
    path: z.object({
      id: z.string().min(1).max(MAX_KEYWORD_LENGTH),
    }),
    body: z.object({
      status: z.enum(EMITTED_INVESTIGATION_STATUSES),
    }),
  }),
  handler: async ({ request, params, getInvestigationsClient, getTriggerEmitter }) => {
    const client = getInvestigationsClient(request);
    const executionId = request.isInternalApiRequest
      ? getEmitterWorkflowExecutionIdFromRequest(request)
      : undefined;
    // Failed runs report from `nightshift.handleInvestigationFailure`, which the workflow runs
    // instead of this route, so only a completed run reports here. Telemetry does not depend on
    // workflow triggers or a recorded subject, so it starts before either check. It is not
    // awaited: its reads must not delay the completed trigger or the notifications after it, and
    // it never throws.
    if (executionId && params.body.status === 'completed') {
      void client.reportRunEnded(params.path.id, executionId, 'completed');
    }

    const emitter = getTriggerEmitter(request);
    if (!emitter) {
      return { accepted: false };
    }

    const accepted = await emitInvestigationLifecycleEvent({
      client,
      emitter,
      investigationId: params.path.id,
      executionId,
      status: params.body.status,
    }).catch(rethrowInvestigationClientError);
    if (!accepted) {
      return { accepted: false };
    }

    // Emission is fire-and-forget (the workflow step uses on-failure: continue), so this
    // acknowledges enqueue rather than delivery.
    return { accepted: true };
  },
});
