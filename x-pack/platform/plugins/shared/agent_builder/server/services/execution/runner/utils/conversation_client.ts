/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UserIdAndName } from '@kbn/agent-builder-common';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { ExecutionRunAs } from '@kbn/agent-builder-server/execution';
import type { ConversationClient, ConversationService } from '../../../conversation';

/**
 * Returns the conversation client of a run. Under a bound service account's credential the
 * conversation still belongs to the caller.
 */
export const getRunConversationClient = ({
  conversationService,
  request,
  owner,
  runAs,
}: {
  conversationService: ConversationService;
  request: KibanaRequest;
  owner?: UserIdAndName;
  runAs?: ExecutionRunAs;
}): Promise<ConversationClient> => {
  if (!owner) {
    return conversationService.getScopedClient({ request });
  }

  return conversationService.getScopedClientAsUser({
    request,
    user: { ...owner, isAdmin: false },
    runAs: runAs?.serviceAccountId,
  });
};
