/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PortabilityReasonCode } from './portability_codes';

/** Raised when the declarative format can't express an action; `reason` is its free-text message. */
export class NotPortable extends Error {
  readonly code: PortabilityReasonCode | undefined;

  constructor(message: string, code?: PortabilityReasonCode) {
    super(message);
    this.code = code;
  }
}

/** Throws `NotPortable`; the reason text is what `classifyReason` keys on, so keep it stable. */
export const fail = (message: string, code?: PortabilityReasonCode): never => {
  throw new NotPortable(message, code);
};
