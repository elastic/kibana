/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AiIndexChangeHandler } from '../ai_indices/changes';
import type { RecordCreatedWhilePaused } from '../run_settings/paused_snapshot';
import { shouldDream } from './schedule';
import type { DreamingScheduleService } from './schedule';

export const DREAMING_CHANGE_HANDLER_ID = 'dreaming_schedule';

/**
 * Reconciles the dreaming workflows of an AI index when its dreaming config, Link relationships
 * intent or dest is saved. While dreaming is unavailable, it only removes workflows. A workflow it
 * installs while Run automations is off is installed disabled and recorded for the resume.
 */
export const createDreamingChangeHandler = (
  getScheduleService: () => DreamingScheduleService,
  isDreamingAvailable: (spaceId: string) => Promise<boolean>,
  recordCreatedWhilePaused?: RecordCreatedWhilePaused
): AiIndexChangeHandler => ({
  id: DREAMING_CHANGE_HANDLER_ID,
  fields: ['dreaming', 'dest', 'run_automations'],
  when: 'saved',
  onChange: async ({ aiIndexId, spaceId, request, previous, current, changed }) => {
    if (!current) {
      await getScheduleService().remove({ aiIndexId, spaceId, request });
      return;
    }
    // A change of the pause state alone is applied by the run settings service.
    const onlyPauseChanged =
      changed.size === 1 &&
      changed.has('run_automations') &&
      previous?.run_automations?.link_relationships === current.run_automations?.link_relationships;
    if (onlyPauseChanged) {
      return;
    }
    if (shouldDream(current) && !(await isDreamingAvailable(spaceId))) {
      return;
    }
    const { installed } = await getScheduleService().reconcile({
      aiIndex: current,
      spaceId,
      request,
      ...(previous && { previous }),
    });
    await recordCreatedWhilePaused?.({ aiIndexId, spaceId, workflowIds: installed });
  },
});
