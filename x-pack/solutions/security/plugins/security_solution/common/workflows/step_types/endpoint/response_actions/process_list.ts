/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { PROCESS_COMMAND_MAX_LENGTH, PROCESS_ENTITY_ID_MAX_LENGTH } from './process_target';

export const PROCESS_PID_MAX_LENGTH = 32;
export const PROCESS_USER_MAX_LENGTH = 256;
export const GET_RUNNING_PROCESSES_DEFAULT_MAX_PROCESSES = 100;
export const GET_RUNNING_PROCESSES_MAX_PROCESSES = 1000;
/** A `max_processes` digit string (1-9999; the 1000 cap is checked after conversion). */
export const GET_RUNNING_PROCESSES_MAX_PROCESSES_PATTERN = /^[1-9][0-9]{0,3}$/;

/** Builds the bounded process entry fields while keeping Zod schemas lazy. */
export const buildProcessListEntryShape = () => ({
  pid: z.string().min(1).max(PROCESS_PID_MAX_LENGTH),
  user: z.string().max(PROCESS_USER_MAX_LENGTH),
  command: z.string().max(PROCESS_COMMAND_MAX_LENGTH),
  entity_id: z.string().min(1).max(PROCESS_ENTITY_ID_MAX_LENGTH).optional(),
});

/** Builds the optional per-host process list result fields. */
export const buildProcessListResultFieldsShape = () => ({
  process_count: z.number().int().min(0).optional(),
  processes: z
    .array(z.object(buildProcessListEntryShape()))
    .max(GET_RUNNING_PROCESSES_MAX_PROCESSES)
    .optional(),
  processes_truncated: z.literal(true).optional(),
});

export type ProcessListEntry = z.infer<z.ZodObject<ReturnType<typeof buildProcessListEntryShape>>>;
export type ProcessListResultFields = z.infer<
  z.ZodObject<ReturnType<typeof buildProcessListResultFieldsShape>>
>;
