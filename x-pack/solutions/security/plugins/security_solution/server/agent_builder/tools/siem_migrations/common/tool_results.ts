/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolResultType } from '@kbn/agent-builder-common';
import { getToolResultId } from '@kbn/agent-builder-server/tools';
import type { SelfClientResponse } from '../../../../common/self_client/self_client';

/**
 * Extracts a human-readable message from a failed self-client response: the route's own
 * `body.message` when present, otherwise the fallback (when given) with the HTTP status
 * and the transport message.
 */
export const routeErrorMessage = (
  response: SelfClientResponse & { ok: false },
  fallbackMessage?: string
): string => {
  if (response.body && typeof response.body === 'object' && 'message' in response.body) {
    return String(response.body.message);
  }
  return fallbackMessage !== undefined
    ? `${fallbackMessage} (HTTP ${response.status}): ${response.message}`
    : `HTTP ${response.status}: ${response.message}`;
};

/** Builds a tool error result from a failed self-client response, extracting its message body. */
export const createToolErrorResult = (
  response: SelfClientResponse & { ok: false },
  fallbackMessage: string
) => createToolError(routeErrorMessage(response, fallbackMessage));

/** Builds a tool error result from a plain message. */
export const createToolError = (message: string) => ({
  results: [
    {
      tool_result_id: getToolResultId(),
      type: ToolResultType.error,
      data: {
        message,
      },
    },
  ],
});

/**
 * Builds a privilege-denied error result for mutating SIEM migration actions.
 *
 * @param action - Short phrase describing the action that failed (e.g. "install migration rules").
 * @param requiredPrivileges - Human-readable privilege list to include in the error message.
 *   Defaults to the standard Automatic Migration read-only requirement; override for tools
 *   that require additional privileges (e.g. install, which also needs Detection Rules: All).
 */
export const createMissingPrivilegeError = (
  action: string,
  requiredPrivileges = 'Security > Automatic Migration: All and Rules: Read'
) => ({
  results: [
    {
      tool_result_id: getToolResultId(),
      type: ToolResultType.error,
      data: {
        message: `The current user does not have the required privileges to ${action}. Ask the user to grant ${requiredPrivileges}.`,
      },
    },
  ],
});
