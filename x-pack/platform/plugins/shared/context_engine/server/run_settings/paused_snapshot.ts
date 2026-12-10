/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AiIndexService } from '../ai_indices/service';

/**
 * Records workflows created while Run automations is off as on in the pause snapshot, so a
 * resume enables them. Does nothing for an AI index that is not paused.
 */
export type RecordCreatedWhilePaused = (params: {
  aiIndexId: string;
  spaceId: string;
  workflowIds: readonly string[];
}) => Promise<void>;

export const createPausedSnapshotRecorder =
  (getAiIndexService: () => Pick<AiIndexService, 'updateRunSettings'>): RecordCreatedWhilePaused =>
  async ({ aiIndexId, spaceId, workflowIds }) => {
    if (workflowIds.length === 0) {
      return;
    }
    await getAiIndexService().updateRunSettings(aiIndexId, spaceId, ({ run_automations }) => {
      if (run_automations?.paused !== true) {
        return undefined;
      }
      return {
        run_automations: {
          ...run_automations,
          snapshot: {
            ...run_automations.snapshot,
            ...Object.fromEntries(workflowIds.map((id) => [id, true])),
          },
        },
      };
    });
  };
