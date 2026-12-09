/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  AiIndexNotFoundError,
  AiIndexWriteForbiddenError,
  ContextEngineDisabledError,
  MemoryDisabledError,
  MemoryForbiddenError,
  RememberCapacityError,
  SessionMemoryNotFoundError,
} from '@kbn/context-engine-plugin/server';
import { NO_PROFILE_MESSAGE } from '@kbn/context-engine-plugin/server/session_memory_client/errors';

export const NO_PROFILE_TOOL_MESSAGE =
  'The caller has no user profile, so the memory cannot be attributed to a user. Log in to Kibana once to create a profile, or use an API key whose owner has one.';

export const UNEXPECTED_ERROR_TOOL_MESSAGE =
  'An unexpected error occurred. Details are in the Kibana logs.';

const KNOWN_ERRORS = [
  AiIndexNotFoundError,
  AiIndexWriteForbiddenError,
  ContextEngineDisabledError,
  MemoryDisabledError,
  MemoryForbiddenError,
  RememberCapacityError,
  SessionMemoryNotFoundError,
] as const;

const isKnownError = (error: unknown): error is Error =>
  KNOWN_ERRORS.some((KnownError) => error instanceof KnownError);

/**
 * The message a memory tool returns for a session memory client error. Like the memory routes, it
 * shows only the client's own errors: anything else can come from the store, which runs as the
 * internal user, so its details stay in the logs.
 */
export const getMemoryToolErrorMessage = (error: unknown): string => {
  if (error instanceof MemoryForbiddenError && error.message === NO_PROFILE_MESSAGE) {
    return NO_PROFILE_TOOL_MESSAGE;
  }
  if (isKnownError(error)) {
    return error.message;
  }
  return UNEXPECTED_ERROR_TOOL_MESSAGE;
};
