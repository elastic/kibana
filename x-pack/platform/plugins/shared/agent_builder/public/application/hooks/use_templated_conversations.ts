/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery, type UseQueryResult } from '@kbn/react-query';
import { queryKeys } from '../query_keys';
import { useAgentBuilderServices } from './use_agent_builder_service';
import type { TemplatedConversationsStatus } from '../../services/conversations/conversations_service';

/** Registered templates, and whether templated-conversation management is on. */
export const useTemplatedConversations = (): UseQueryResult<TemplatedConversationsStatus> => {
  const { conversationsService } = useAgentBuilderServices();
  return useQuery({
    queryKey: queryKeys.templatedConversations.status,
    queryFn: () => conversationsService.getTemplatedConversations(),
  });
};
