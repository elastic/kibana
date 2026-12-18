/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod/v4';
import {
  PROCESS_COMMAND_MAX_LENGTH,
  PROCESS_ENTITY_ID_MAX_LENGTH,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/process_target';
import type { buildProcessResultFieldsShape } from '../../../../../../common/workflows/step_types/endpoint/response_actions/process_target';
import type { ToResultFields } from './poll';

type ProcessResultFields = z.infer<z.ZodObject<ReturnType<typeof buildProcessResultFieldsShape>>>;

/**
 * Reads bounded process fields from an agent response. It ignores the poll's mapper context, so it is
 * checked against `ToResultFields` with `satisfies` and stays callable with the content alone.
 */
export const toProcessResultFields = ((content: unknown): ProcessResultFields => {
  if (typeof content !== 'object' || content === null) return {};
  const fields: Record<string, string | number> = {};
  if ('pid' in content) {
    const { pid } = content;
    if (typeof pid === 'number' && Number.isSafeInteger(pid) && pid >= 1) fields.pid = pid;
  }
  if ('entity_id' in content) {
    const { entity_id: entityId } = content;
    if (
      typeof entityId === 'string' &&
      entityId.length >= 1 &&
      entityId.length <= PROCESS_ENTITY_ID_MAX_LENGTH
    ) {
      fields.entity_id = entityId;
    }
  }
  if ('command' in content) {
    const { command } = content;
    if (typeof command === 'string' && command.length > 0) {
      fields.command = command.slice(0, PROCESS_COMMAND_MAX_LENGTH);
    }
  }
  return fields;
}) satisfies ToResultFields<ProcessResultFields>;
