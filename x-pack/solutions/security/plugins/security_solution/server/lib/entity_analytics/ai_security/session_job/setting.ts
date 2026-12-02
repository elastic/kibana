/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectsRepository } from '@kbn/core/server';
import { AI_AGENT_SESSIONS_SETTING } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';

/**
 * Whether the space's advanced setting turns the session maintainer on. The maintainer runs from a
 * task with no request, so it reads the space's `config` saved object directly, which is where
 * Advanced Settings keeps the value. A missing object, or a read that fails, is off.
 */
export const isAiAgentSessionsEnabled = async ({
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
    return config.attributes[AI_AGENT_SESSIONS_SETTING] === true;
  } catch (error) {
    return false;
  }
};

/**
 * The spaces whose advanced setting has the session job on. The setting lives in each space's
 * `config` saved object, so one find across namespaces answers it without asking the spaces plugin.
 * A space that never changed the setting has no value, which is off.
 */
export const getSpacesWithAiAgentSessions = async ({
  repository,
  kibanaVersion,
}: {
  repository: Pick<ISavedObjectsRepository, 'find'>;
  kibanaVersion: string;
}): Promise<string[]> => {
  const { saved_objects: configs } = await repository.find<Record<string, unknown>>({
    type: 'config',
    namespaces: ['*'],
    perPage: 1000,
  });
  return configs
    .filter(
      ({ id, attributes }) => id === kibanaVersion && attributes[AI_AGENT_SESSIONS_SETTING] === true
    )
    .flatMap(({ namespaces }) => namespaces ?? []);
};
