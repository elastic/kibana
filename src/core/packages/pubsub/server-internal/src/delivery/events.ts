/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export type LogLevel = 'debug' | 'warn' | 'error';

/** Why a consumer moved past an event without handling it. */
export type SkipReason = 'invalid_event' | 'handler_failed';

/** What a step did, for the loop to log and count. Never part of the state. */
export type DeliveryEvent =
  | { readonly type: 'transitioned' }
  | { readonly type: 'log'; readonly level: LogLevel; readonly message: string }
  | { readonly type: 'skipped'; readonly reason: SkipReason; readonly message: string };

export const TRANSITIONED: DeliveryEvent = { type: 'transitioned' };

export const logEvent = (level: LogLevel, message: string): DeliveryEvent => ({
  type: 'log',
  level,
  message,
});

export const skippedEvent = (reason: SkipReason, message: string): DeliveryEvent => ({
  type: 'skipped',
  reason,
  message,
});
