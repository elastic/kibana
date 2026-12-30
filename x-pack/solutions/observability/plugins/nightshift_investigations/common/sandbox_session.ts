/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const SANDBOX_SESSION_FINISH_API_PATH = (sessionId: string): string =>
  `/internal/nightshift/sandbox/sessions/${encodeURIComponent(sessionId)}/_finish`;

export const MAX_SANDBOX_FINISH_REASON_LENGTH = 64;

export interface FinishSandboxSessionRequest {
  reason?: string;
}

export interface FinishSandboxSessionResponse {
  released: boolean;
}
