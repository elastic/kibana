/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { ExecutionStatus } from '@kbn/workflows';
import type { GetTriggerEmitter } from '../types';
import { INVESTIGATION_FAILED_TRIGGER_ID } from '../../common/workflows/triggers';
import {
  sendInvestigationNotificationsForExecution,
  type InvestigationNotificationDeps,
  type InvestigationNotificationSource,
} from './notifications/send_investigation_notifications';
import {
  notifyInvestigationNotCreated,
  wasReportedAsNotCreated,
  type NotCreatedNoticeDeps,
} from './notifications/notify_investigation_not_created';

/**
 * Reconciles a persisted failed, timed-out or cancelled run using its original context and
 * destinations.
 */
export const reportUnsuccessfulInvestigation = async (
  deps: InvestigationNotificationDeps &
    NotCreatedNoticeDeps & { getTriggerEmitter: GetTriggerEmitter },
  source: InvestigationNotificationSource
): Promise<void> => {
  if (source.abortSignal.aborted) return;
  const client = deps.getInvestigationsClient(source.request, source.spaceId);
  const run = await client.getUnsuccessfulRun(source.executionId);
  if (!run) return;
  const { execution, investigationId, cause } = run;
  const runSource = { ...source, executionId: execution.id };
  const phase = cause.status === ExecutionStatus.TIMED_OUT ? 'timed_out' : 'failed';
  const reason = (
    (cause.status === ExecutionStatus.CANCELLED
      ? i18n.translate('xpack.nightshiftInvestigations.sweep.cancelledErrorMessage', {
          defaultMessage: 'Investigation was stopped',
        })
      : cause.error?.message?.trim()) ||
    (phase === 'timed_out' || cause.error?.type === 'TimeoutError'
      ? i18n.translate('xpack.nightshiftInvestigations.sweep.timeoutErrorMessage', {
          defaultMessage: 'Investigation exceeded its workflow timeout',
        })
      : i18n.translate('xpack.nightshiftInvestigations.sweep.failureErrorMessage', {
          defaultMessage: 'Investigation stopped unexpectedly',
        }))
  ).slice(0, 10_000);
  let recoveryError: Error | undefined;
  // A subject attachment failure must not prevent notification delivery; the event may already exist.
  try {
    await client.ensureForFailure(investigationId, execution.id, reason);
  } catch (error) {
    recoveryError = error instanceof Error ? error : new Error(String(error));
    source.logger.warn(
      `Could not recover investigation ${investigationId}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    await notifyInvestigationNotCreated(deps, runSource, { investigationId, reason });
  }
  // A not-created notice already reported this execution, even if the investigation exists now.
  if (!recoveryError && (await wasReportedAsNotCreated(deps, runSource))) {
    source.logger.warn(
      `Skipping the failure notification for investigation ${investigationId}: execution ${execution.id} was reported before its investigation existed`
    );
    return;
  }
  let latestRun = false;
  try {
    latestRun = await client.isLatestInvestigationRun(execution);
  } catch (error) {
    source.logger.warn(
      `Could not determine the latest investigation run: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
  try {
    await sendInvestigationNotificationsForExecution(deps, runSource, {
      investigationId,
      phase,
      reason,
      onTerminalPhaseSelected: latestRun
        ? async () => {
            try {
              const emitter = deps.getTriggerEmitter(source.request);
              const subject = await client.getLifecycleSubject(investigationId);
              if (!emitter || !subject) return;
              const correlation = await client.getLifecycleCorrelation(
                investigationId,
                execution.id
              );
              // Timeouts remain unsuccessful outcomes for existing failure-trigger subscribers.
              emitter(INVESTIGATION_FAILED_TRIGGER_ID, {
                investigation_id: investigationId,
                workflow_execution_id: execution.id,
                execution_id: execution.id,
                ...correlation,
                subject: subject.subject,
                trigger_type: subject.triggerType,
                started_at: execution.startedAt || subject.startedAt,
                status: 'failed',
                completed_at: execution.finishedAt || subject.startedAt,
              });
            } catch (error) {
              source.logger.warn(
                `Could not emit investigation failure: ${
                  error instanceof Error ? error.message : String(error)
                }`
              );
            }
          }
        : undefined,
    });
  } catch (error) {
    if (!recoveryError) throw error;
    source.logger.warn(
      `Could not deliver investigation failure notification for ${investigationId}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    // A missing notification context after failed creation is not proof of deletion.
    throw recoveryError;
  }
  // Slack delivery remains independent; retain this candidate for context recovery on the next sweep.
  if (recoveryError) throw recoveryError;
};
