/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { serviceAccountUserId } from '@kbn/agent-builder-common';
import type { CoreStart } from '@kbn/core/server';

type AuthenticatedPrincipal = ReturnType<CoreStart['security']['authc']['getPrincipal']>;

export interface MemoryCaller {
  principal: AuthenticatedPrincipal;
  getCurrentProfileId: () => Promise<string | null>;
}

/** Returns the caller's own memory key: a service account's id, else the user profile id. */
export const resolveCallerMemoryId = async ({
  principal,
  getCurrentProfileId,
}: MemoryCaller): Promise<string | undefined> => {
  if (principal?.type === 'service_account') {
    return serviceAccountUserId(principal.serviceAccountId);
  }
  return (await getCurrentProfileId()) ?? undefined;
};
