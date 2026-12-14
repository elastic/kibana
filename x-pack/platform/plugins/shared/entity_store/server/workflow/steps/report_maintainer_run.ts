/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { reportMaintainerRunStepCommonDefinition } from '../../../common/workflow/steps/report_maintainer_run';
import {
  ENTITY_MAINTAINER_RUN_SUMMARY_EVENT,
  type TelemetryReporter,
} from '../../telemetry/events';

const MAX_TELEMETRY_ERROR_MESSAGE_LENGTH = 500;

export const getReportMaintainerRunStepDefinition = (analytics: TelemetryReporter) =>
  createServerStepDefinition({
    ...reportMaintainerRunStepCommonDefinition,
    handler: async (context) => {
      const {
        maintainer_id: id,
        source_id: sourceId,
        outcome,
        failed_stage: failedStage,
        error_type: errorType,
        error_message: errorMessage,
        iterations,
        truncated,
        scanned,
        qualified,
        applied,
        dropped_not_in_store: droppedNotInStore,
        target_ids_not_in_store: targetIdsNotInStore,
        failed,
        metadata_docs_applied: metadataDocsApplied,
        metadata_docs_failed: metadataDocsFailed,
      } = context.input;
      const { workflow, execution } = context.contextManager.getContext();

      analytics.reportEvent(ENTITY_MAINTAINER_RUN_SUMMARY_EVENT, {
        id,
        namespace: workflow.spaceId,
        runId: execution.id,
        durationMs: Date.now() - new Date(execution.startedAt).getTime(),
        iterations,
        truncated,
        aborted: false,
        // An empty value is what a workflow template renders when the run has no error.
        ...(errorType ? { errorClass: errorType } : {}),
        ...(errorMessage
          ? { errorMessage: errorMessage.substring(0, MAX_TELEMETRY_ERROR_MESSAGE_LENGTH) }
          : {}),
        funnel: {
          scanned,
          qualified,
          // A relationship workflow has no distinct proposal phase.
          proposed: qualified,
          applied,
          droppedNotInStore,
          ...(targetIdsNotInStore === undefined ? {} : { targetIdsNotInStore }),
          failed,
          metadataDocsApplied,
          metadataDocsFailed,
        },
        sources: [
          {
            id: sourceId,
            scanned,
            qualified,
            outcome,
            applied,
            ...(outcome === 'error' && failedStage ? { failedStage } : {}),
          },
        ],
      });

      return { output: { reported: true } };
    },
  });
