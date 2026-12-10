/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildPath } from '@kbn/core-http-browser';
import type { HttpStart } from '@kbn/core-http-browser';
import type { SessionMemoryExistsResponse } from '@kbn/context-engine-common';
import {
  AI_INDEX_INTERNAL_API_VERSION,
  AI_INDEX_SESSION_MEMORY_EXISTS_PATH,
} from '../../../common/constants';

/** Whether the current user saved a session memory for an AI index. */
export const getSessionMemoryExists = (
  http: HttpStart,
  { aiIndexId, signal }: { aiIndexId: string; signal?: AbortSignal }
): Promise<SessionMemoryExistsResponse> =>
  http.get<SessionMemoryExistsResponse>(
    buildPath(AI_INDEX_SESSION_MEMORY_EXISTS_PATH, { aiIndexId }),
    {
      version: AI_INDEX_INTERNAL_API_VERSION,
      ...(signal ? { signal } : {}),
    }
  );
