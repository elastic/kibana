/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ProcessListEntry,
  ProcessListResultFields,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/process_list';
import {
  PROCESS_PID_MAX_LENGTH,
  PROCESS_USER_MAX_LENGTH,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/process_list';
import {
  PROCESS_COMMAND_MAX_LENGTH,
  PROCESS_ENTITY_ID_MAX_LENGTH,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/process_target';
import type { ToResultFields } from './poll';

const normaliseEntry = (entry: unknown): ProcessListEntry | undefined => {
  if (!entry || typeof entry !== 'object' || !('pid' in entry)) return;
  const { pid: reportedPid } = entry;
  const pid =
    typeof reportedPid === 'number' && Number.isSafeInteger(reportedPid)
      ? String(reportedPid)
      : reportedPid;
  if (typeof pid !== 'string' || !pid.length || pid.length > PROCESS_PID_MAX_LENGTH) return;
  const user =
    'user' in entry && typeof entry.user === 'string'
      ? entry.user.slice(0, PROCESS_USER_MAX_LENGTH)
      : '';
  const command =
    'command' in entry && typeof entry.command === 'string'
      ? entry.command.slice(0, PROCESS_COMMAND_MAX_LENGTH)
      : '';
  const entityId = 'entity_id' in entry ? entry.entity_id : undefined;
  return {
    pid,
    user,
    command,
    ...(typeof entityId === 'string' &&
    entityId.length > 0 &&
    entityId.length <= PROCESS_ENTITY_ID_MAX_LENGTH
      ? { entity_id: entityId }
      : {}),
  };
};

/** Maps successful host process entries within the cap and shared output budget. */
export const buildProcessListResultFields =
  (maxProcesses: number): ToResultFields<ProcessListResultFields> =>
  (content, { status, budget }) => {
    if (
      status !== 'success' ||
      !content ||
      typeof content !== 'object' ||
      !('entries' in content) ||
      !Array.isArray(content.entries)
    )
      return {};
    const { entries } = content;
    const processes: ProcessListEntry[] = [];
    let truncated = false;
    for (const entry of entries) {
      if (processes.length >= maxProcesses) break;
      const process = normaliseEntry(entry);
      if (process) {
        const cost = Buffer.byteLength(JSON.stringify(process), 'utf8') + 1;
        if (cost > budget.remainingBytes) {
          budget.remainingBytes = 0;
          truncated = true;
          break;
        }
        budget.remainingBytes -= cost;
        processes.push(process);
      }
    }
    return {
      process_count: entries.length,
      processes,
      ...(truncated ? { processes_truncated: true as const } : {}),
    };
  };
