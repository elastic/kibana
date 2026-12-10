/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
import { NIGHTSHIFT_AUTOMATION_SO_TYPE } from '../../saved_objects/automation_saved_object';
import { AUTOMATION_LIST_FIND_OPTIONS } from '../../routes/automations/list_automations';
import type { NightshiftAutomationAttributes } from './types';

/**
 * Clears `teams` on every automation in the space. Used by ownership purge so team badges and
 * the Automations Team filter do not keep purged ownership slugs.
 */
export const clearAutomationTeams = async (
  soClient: SavedObjectsClientContract
): Promise<number> => {
  const result = await soClient.find<NightshiftAutomationAttributes>(AUTOMATION_LIST_FIND_OPTIONS);
  const toClear = result.saved_objects.filter((so) => (so.attributes.teams?.length ?? 0) > 0);
  if (toClear.length === 0) {
    return 0;
  }
  const updatedAt = new Date().toISOString();
  await soClient.bulkUpdate(
    toClear.map((so) => ({
      type: NIGHTSHIFT_AUTOMATION_SO_TYPE,
      id: so.id,
      attributes: { teams: [], updatedAt },
      version: so.version,
    }))
  );
  return toClear.length;
};
