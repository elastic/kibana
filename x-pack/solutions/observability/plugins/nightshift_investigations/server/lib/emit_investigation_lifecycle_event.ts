/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  INVESTIGATION_COMPLETED_TRIGGER_ID,
  INVESTIGATION_FAILED_TRIGGER_ID,
  INVESTIGATION_STARTED_TRIGGER_ID,
} from '../../common/workflows/triggers';
import type { NightshiftInvestigationsClient } from '../client/investigations_client';
import type { TriggerEmitter } from '../workflows/triggers/emit';

export const emitInvestigationLifecycleEvent = async ({
  client,
  emitter,
  investigationId,
  executionId,
  status,
}: {
  client: Pick<NightshiftInvestigationsClient, 'getLifecycleSubject' | 'getLifecycleCorrelation'>;
  emitter: TriggerEmitter;
  investigationId: string;
  executionId?: string;
  status: 'running' | 'completed' | 'failed';
}): Promise<boolean> => {
  const lifecycleSubject = await client.getLifecycleSubject(investigationId);
  if (!lifecycleSubject) {
    return false;
  }
  const correlation = executionId
    ? await client.getLifecycleCorrelation(investigationId, executionId)
    : {};
  const base = {
    investigation_id: investigationId,
    workflow_execution_id: executionId,
    execution_id: executionId,
    ...correlation,
    subject: lifecycleSubject.subject,
    trigger_type: lifecycleSubject.triggerType,
    started_at: lifecycleSubject.startedAt,
  };

  switch (status) {
    case 'running':
      emitter(INVESTIGATION_STARTED_TRIGGER_ID, { ...base, status: 'running' });
      break;
    case 'completed':
      emitter(INVESTIGATION_COMPLETED_TRIGGER_ID, {
        ...base,
        status: 'completed',
        completed_at: new Date().toISOString(),
      });
      break;
    case 'failed':
      emitter(INVESTIGATION_FAILED_TRIGGER_ID, {
        ...base,
        status: 'failed',
        completed_at: new Date().toISOString(),
      });
      break;
    default: {
      const exhaustiveCheck: never = status;
      throw new Error(`Unsupported investigation lifecycle status: ${exhaustiveCheck}`);
    }
  }
  return true;
};
