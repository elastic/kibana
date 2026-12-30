/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** How a machine treats a failing handler. Fixed when the machine is created, never in its state. */
export interface DeliveryPolicy {
  /** Retries of a failing handler before its event is skipped; 0 skips it at once. */
  readonly maxHandlerRetries: number;
}
