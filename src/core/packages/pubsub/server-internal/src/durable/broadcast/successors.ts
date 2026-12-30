/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ControlState } from './state';

/** The drain's graph. A step's transition can only return the states listed here. */
export const SUCCESSORS = {
  READ_CHECKPOINT: ['READ_CHECKPOINT', 'WAIT_FOR_CHANGE', 'READ_EVENTS'],
  WAIT_FOR_CHANGE: ['WAIT_FOR_CHANGE', 'READ_EVENTS', 'READ_CHECKPOINT'],
  READ_EVENTS: ['READ_CHECKPOINT', 'WAIT_FOR_CHANGE', 'HANDLE_EVENT'],
  HANDLE_EVENT: ['HANDLE_EVENT', 'READ_EVENTS', 'WAIT_FOR_CHANGE'],
} as const satisfies Record<ControlState, readonly ControlState[]>;

/** Where any state goes when its action throws: a bug, recovered centrally by the machine. */
export const RECOVERY_TARGET = 'READ_CHECKPOINT' as const satisfies ControlState;

export type SuccessorsOf<TName extends ControlState> = (typeof SUCCESSORS)[TName][number];
