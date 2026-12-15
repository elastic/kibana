/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';

export const PROCESS_ENTITY_ID_MAX_LENGTH = 256;
export const PROCESS_COMMAND_MAX_LENGTH = 1024;
export const PID_STRING_PATTERN = /^[1-9][0-9]{0,15}$/;
export const PROCESS_TARGET_EXACTLY_ONE_MESSAGE = 'Set exactly one of pid or entity_id.';

/** Builds the pid / entity_id input fields. A builder keeps the Zod schemas lazy. */
export const buildProcessTargetInputShape = () => ({
  pid: z
    .union([
      z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
      z
        .string()
        .regex(PID_STRING_PATTERN)
        // 16 digits can exceed MAX_SAFE_INTEGER, and `Number()` would round them silently.
        .refine((value) => Number.isSafeInteger(Number(value)), {
          message: 'pid must be a safe integer',
        }),
    ])
    .optional()
    .describe(
      'Process ID (integer). Set exactly one of pid or entity_id. With several hosts, use entity_id.'
    ),
  entity_id: z
    .string()
    .min(1)
    .max(PROCESS_ENTITY_ID_MAX_LENGTH)
    .refine((value) => value.trim().length > 0, { message: 'entity_id cannot be blank' })
    .optional()
    .describe(
      'Process entity ID. Set exactly one of pid or entity_id. Preferred with several hosts.'
    ),
});

interface ProcessTargetInput {
  pid?: number | string;
  entity_id?: string;
}

/** Requires exactly one defined process target when attached with superRefine. */
export const refineExactlyOneProcessTarget = (
  { pid, entity_id: entityId }: ProcessTargetInput,
  ctx: z.RefinementCtx
): void => {
  if ((pid !== undefined) === (entityId !== undefined)) {
    ctx.addIssue({ code: 'custom', path: [], message: PROCESS_TARGET_EXACTLY_ONE_MESSAGE });
  }
};

export type ProcessTargetParameters = { pid: number } | { entity_id: string };

/** Converts a validated process target to route parameters, normalizing a digit-string pid. */
export const toProcessTargetParameters = ({
  pid,
  entity_id: entityId,
}: ProcessTargetInput): ProcessTargetParameters => {
  if (pid !== undefined) {
    return { pid: Number(pid) };
  }
  if (entityId !== undefined) {
    return { entity_id: entityId };
  }
  throw new Error(PROCESS_TARGET_EXACTLY_ONE_MESSAGE);
};

/** Builds the per-host pid / entity_id / command result fields. A builder keeps the Zod schemas lazy. */
export const buildProcessResultFieldsShape = () => ({
  pid: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
  entity_id: z.string().min(1).max(PROCESS_ENTITY_ID_MAX_LENGTH).optional(),
  command: z.string().min(1).max(PROCESS_COMMAND_MAX_LENGTH).optional(),
});
