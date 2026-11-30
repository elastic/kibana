/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MemoryForbiddenError } from '@kbn/context-engine-plugin/server';
import { NO_PROFILE_MESSAGE } from '@kbn/context-engine-plugin/server/session_memory_client/errors';

export const NO_PROFILE_TOOL_MESSAGE =
  'The caller has no user profile, so the memory cannot be attributed to a user. Log in to Kibana once to create a profile, or use an API key whose owner has one.';

/** The message a memory tool returns for a session memory client error. */
export const getMemoryToolErrorMessage = (error: unknown): string => {
  // The client's no-profile message suggests `user_id`, which the memory tools do not accept.
  if (error instanceof MemoryForbiddenError && error.message === NO_PROFILE_MESSAGE) {
    return NO_PROFILE_TOOL_MESSAGE;
  }
  return error instanceof Error ? error.message : String(error);
};
