/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AiIndexChangeHandler } from '../ai_indices/changes';
import type { RecordCreatedWhilePaused } from '../run_settings/paused_snapshot';
import { feedbackAnalysisWorkflowIdFor } from './schedule';
import type { FeedbackAnalysisScheduleService } from './schedule';

export const FEEDBACK_ANALYSIS_CHANGE_HANDLER_ID = 'feedback_analysis_schedule';

/**
 * Keeps the feedback analysis schedule of a saved AI index in line with its configuration. While
 * Run automations is off, the workflow is installed disabled and recorded for the resume.
 */
export const createFeedbackAnalysisChangeHandler = (
  getScheduleService: () => FeedbackAnalysisScheduleService,
  recordCreatedWhilePaused?: RecordCreatedWhilePaused
): AiIndexChangeHandler => ({
  id: FEEDBACK_ANALYSIS_CHANGE_HANDLER_ID,
  fields: ['feedback_analysis'],
  when: 'saved',
  onChange: async ({ aiIndexId, spaceId, request, previous, current }) => {
    if (!current) {
      await getScheduleService().remove({ aiIndexId, spaceId });
      return;
    }
    const { installed } = await getScheduleService().reconcile({
      aiIndexId,
      spaceId,
      ...(current.feedback_analysis ? { feedbackAnalysis: current.feedback_analysis } : {}),
      ...(previous?.feedback_analysis && {
        previousFeedbackAnalysis: previous.feedback_analysis,
      }),
      paused: current.run_automations?.paused === true,
      request,
    });
    if (installed) {
      await recordCreatedWhilePaused?.({
        aiIndexId,
        spaceId,
        workflowIds: [feedbackAnalysisWorkflowIdFor(aiIndexId, spaceId)],
      });
    }
  },
});
