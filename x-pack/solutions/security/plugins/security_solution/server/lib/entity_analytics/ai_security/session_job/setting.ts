/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectsRepository, Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { stripVersionQualifier } from '@kbn/std';
import { AI_AGENT_SESSIONS_STORE_SETTING } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';

/**
 * Whether the space's advanced setting turns the session maintainer on. The maintainer runs from a
 * task with no request, so it reads the space's `config` saved object directly, which is where
 * Advanced Settings keeps the value. Core names that object with the version minus its qualifier, so
 * `9.7.0-SNAPSHOT` reads `config:9.7.0`. A missing object is off. Any other failure is off too, with a warning.
 */
export const isSessionStoreOn = async ({
  repository,
  namespace,
  kibanaVersion,
  logger,
}: {
  repository: Pick<ISavedObjectsRepository, 'get'>;
  namespace: string;
  kibanaVersion: string;
  logger: Pick<Logger, 'warn'>;
}): Promise<boolean> => {
  try {
    const config = await repository.get<Record<string, unknown>>(
      'config',
      stripVersionQualifier(kibanaVersion),
      {
        namespace: namespace === 'default' ? undefined : namespace,
      }
    );
    return config.attributes[AI_AGENT_SESSIONS_STORE_SETTING] === true;
  } catch (error) {
    if (!SavedObjectsErrorHelpers.isNotFoundError(error)) {
      logger.warn(`[ai_agent_session] Could not read the sessions setting, so it is off: ${error}`);
    }
    return false;
  }
};
