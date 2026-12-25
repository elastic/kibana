/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';

/**
 * One connector holds one credential: the API token (X-RFToken) for the platform actions, or
 * the Sandbox API key (Bearer) for the Sandbox actions. The stored secrets carry the auth type.
 */
export type RecordedFutureCredential = 'api_key_header' | 'bearer';

const CREDENTIAL_NAMES: Record<RecordedFutureCredential, string> = {
  api_key_header: 'the API token (X-RFToken)',
  bearer: 'the Sandbox API key',
};

export const usesCredential = (ctx: ActionContext, credential: RecordedFutureCredential) =>
  ctx.secrets?.authType === credential;

/**
 * Wraps each action so that it fails before any request when the connector was set up with
 * the other credential, naming the action and the credential it needs.
 */
export const requireCredential = (
  credential: RecordedFutureCredential,
  actions: ConnectorSpec['actions']
): ConnectorSpec['actions'] => {
  const other: RecordedFutureCredential = credential === 'bearer' ? 'api_key_header' : 'bearer';
  return Object.fromEntries(
    Object.entries(actions).map(([name, action]) => [
      name,
      {
        ...action,
        handler: async (ctx: ActionContext, input: unknown) => {
          if (!usesCredential(ctx, credential)) {
            throw new Error(
              `Recorded Future ${name}: this action needs a Recorded Future connector set up with ${CREDENTIAL_NAMES[credential]}; this connector uses ${CREDENTIAL_NAMES[other]}.`
            );
          }
          return action.handler(ctx, input);
        },
      },
    ])
  );
};
