/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OtherResult } from '@kbn/agent-builder-common';
import type { ToolHandlerStandardReturn } from '@kbn/agent-builder-server';
import { createErrorResult, createOtherResult } from '@kbn/agent-builder-server';
import type { KibanaRequest } from '@kbn/core/server';
import type { SloClient } from '../../client';
import { SLOError } from '../../errors';
import type { SloToolDeps } from './types';

export const runSloTool = async (
  { getSloClient, logger }: SloToolDeps,
  {
    action,
    request,
    run,
  }: {
    action: string;
    request: KibanaRequest;
    run: (sloClient: SloClient) => Promise<OtherResult['data']>;
  }
): Promise<ToolHandlerStandardReturn> => {
  try {
    const sloClient = await getSloClient(request);
    return { results: [createOtherResult(await run(sloClient))] };
  } catch (error) {
    const message = `Failed to ${action}: ${error instanceof Error ? error.message : String(error)}`;
    if (error instanceof SLOError) {
      logger.debug(message);
    } else {
      logger.warn(message);
    }
    return { results: [createErrorResult(message)] };
  }
};
