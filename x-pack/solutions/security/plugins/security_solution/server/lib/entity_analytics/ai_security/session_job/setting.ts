/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectsRepository } from '@kbn/core/server';
import { AI_AGENT_SESSIONS_STORE_SETTING } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';

/**
 * Whether the space's advanced setting turns the session maintainer on. The maintainer runs from a
 * task with no request, so it reads the space's `config` saved object directly, which is where
 * Advanced Settings keeps the value. A missing object, or a read that fails, is off.
 */
export const isSessionStoreOn = async ({
  repository,
  namespace,
  kibanaVersion,
}: {
  repository: Pick<ISavedObjectsRepository, 'get'>;
  namespace: string;
  kibanaVersion: string;
}): Promise<boolean> => {
  try {
    const config = await repository.get<Record<string, unknown>>('config', kibanaVersion, {
      namespace: namespace === 'default' ? undefined : namespace,
    });
    return config.attributes[AI_AGENT_SESSIONS_STORE_SETTING] === true;
  } catch (error) {
    return false;
  }
};
