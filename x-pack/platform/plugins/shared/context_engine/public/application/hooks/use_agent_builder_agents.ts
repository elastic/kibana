/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentConfiguration, AgentDefinition } from '@kbn/agent-builder-common';
import type { HttpStart } from '@kbn/core/public';
import { useQuery } from '@kbn/react-query';
import { contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

/** Agent Builder agent option for agent pickers. */
export interface AgentBuilderAgentOption {
  id: string;
  name: string;
}

/** The fields this plugin reads from an Agent Builder agent, as the agents API returns it. */
export type AgentBuilderAgent = Pick<AgentDefinition, 'id' | 'name' | 'readonly'> & {
  permissions: { update_agent: boolean };
  configuration: Pick<AgentConfiguration, 'ai_indices'>;
};

export interface ListAgentBuilderAgentsResponse {
  results: AgentBuilderAgent[];
}

export const AGENT_BUILDER_AGENTS_PATH = '/api/agent_builder/agents';

export const fetchAgentBuilderAgents = (
  http: HttpStart,
  signal?: AbortSignal
): Promise<ListAgentBuilderAgentsResponse> =>
  http.get<ListAgentBuilderAgentsResponse>(AGENT_BUILDER_AGENTS_PATH, { signal });

/** Lists Agent Builder agents for the feedback-agent selector. */
export const useAgentBuilderAgents = (): {
  agents: AgentBuilderAgentOption[];
  isLoading: boolean;
  error: Error | undefined;
} => {
  const {
    services: { http },
  } = useKibana();

  const { data, isLoading, error } = useQuery<ListAgentBuilderAgentsResponse, Error>({
    queryKey: contextEngineQueryKeys.agentBuilder.agents(),
    queryFn: ({ signal }) => fetchAgentBuilderAgents(http, signal),
  });

  return {
    agents: (data?.results ?? []).map(({ id, name }) => ({ id, name })),
    isLoading,
    error: error ?? undefined,
  };
};
