/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { DEFAULT_TRIAGE_AUTOMATION } from '../../../common';
import { createAutomation, type CreateAutomationDeps } from './create_automation';

/** Creates the default triage automation; an existing one is kept and other failures are only logged. */
export const createDefaultAutomation = async (deps: CreateAutomationDeps): Promise<void> => {
  const { id, name, description, tags, severities, promptTemplate, dailyDispatchLimit } =
    DEFAULT_TRIAGE_AUTOMATION;
  try {
    await createAutomation({
      id,
      input: {
        name,
        description,
        tags: ['template', ...tags],
        automationType: 'managed',
        isEnabled: true,
        trigger: { rows: [{ kind: 'alert', severities }] },
        execution: { promptTemplate },
        completions: [],
        runtime: { dailyDispatchLimit },
      },
      deps,
    });
  } catch (error) {
    if (SavedObjectsErrorHelpers.isConflictError(error)) return;
    deps.logger.warn(`Could not create the default automation [${id}]: ${error.message}`);
  }
};
