/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useQuery, useQueryClient } from '@kbn/react-query';
import { useMemo, useState } from 'react';
import type {
  AgentBuilderAgent,
  AgentBuilderAgentOption,
  ListAgentBuilderAgentsResponse,
} from './use_agent_builder_agents';
import { AGENT_BUILDER_AGENTS_PATH, fetchAgentBuilderAgents } from './use_agent_builder_agents';
import { contextEngineQueryKeys } from './query_keys';
import { useAgentBuilderExperimentalFeatures } from './use_agent_builder_experimental_features';
import { useKibana } from './use_kibana';
import { useMemoryEnabled } from './use_memory_enabled';

/**
 * Why chat agents get nothing from the AI index:
 * - `memoryOff`: the Context Engine memory setting is off.
 * - `experimentalFeaturesOff`: the Agent Builder experimental features setting is off.
 */
export type ChatAgentsDisabledReason = 'memoryOff' | 'experimentalFeaturesOff';

export interface ChatAgents {
  /** False: Agent Builder is missing or the user can't open it, so there is no Chat tab. */
  isAvailable: boolean;
  /** Set when the agents would get nothing from the AI index, so they can't be changed. */
  disabledReason?: ChatAgentsDisabledReason;
  /** Agents the user can edit. */
  options: AgentBuilderAgentOption[];
  /** Chosen agents, saved or not. */
  selectedIds: string[];
  setSelectedIds: (ids: string[]) => void;
  /** Agents that have the AI index, but the user can't edit them. */
  lockedAgentNames: string[];
  /** A saved agent has the AI index. */
  hasConnectedAgent: boolean;
  hasChanges: boolean;
  isLoading: boolean;
  isSaving: boolean;
  error: Error | undefined;
  /** Saves the chosen agents. Resolves false when an agent failed. */
  save: () => Promise<boolean>;
}

// `update_agent` follows only the agent's access mode, so a public agent says true even for a
// user without the "manage agents" privilege, whose update would fail.
const isEditable =
  (canManageAgents: boolean) =>
  ({ readonly, permissions }: AgentBuilderAgent): boolean =>
    canManageAgents && !readonly && permissions.update_agent;

const hasAiIndex = ({ configuration }: AgentBuilderAgent, aiIndexId: string): boolean =>
  configuration.ai_indices?.includes(aiIndexId) ?? false;

const getAgentName = ({ id, name }: AgentBuilderAgent): string => name || id;

const saveSuccessText = i18n.translate('xpack.contextEngine.chatAgents.saveSuccess', {
  defaultMessage: 'Agents saved',
});

const getSaveErrorText = (names: string[]): string =>
  i18n.translate('xpack.contextEngine.chatAgents.saveError', {
    defaultMessage: 'Unable to update {count, plural, one {agent} other {agents}} {names}',
    values: { count: names.length, names: names.join(', ') },
  });

/** The Agent Builder agents that use an AI index in chat, and a draft of the user's changes. */
export const useChatAgents = (
  aiIndexId: string,
  { enabled = true }: { enabled?: boolean } = {}
): ChatAgents => {
  const {
    services: { http, notifications, application },
  } = useKibana();
  const queryClient = useQueryClient();
  const isMemoryEnabled = useMemoryEnabled();
  const isExperimentalEnabled = useAgentBuilderExperimentalFeatures();
  const isAvailable = application.capabilities.agentBuilder?.show === true;
  const canManageAgents = application.capabilities.agentBuilder?.manageAgents === true;
  const queryKey = contextEngineQueryKeys.agentBuilder.agents();

  const { data, isLoading, error } = useQuery<ListAgentBuilderAgentsResponse, Error>({
    queryKey,
    queryFn: ({ signal }) => fetchAgentBuilderAgents(http, signal),
    enabled: enabled && isAvailable,
  });

  // Undefined until the user changes the chosen agents. Kept per AI index, so another one starts fresh.
  const [draft, setDraft] = useState<{ aiIndexId: string; ids: string[] }>();
  const draftIds = draft?.aiIndexId === aiIndexId ? draft.ids : undefined;
  const [isSaving, setIsSaving] = useState(false);

  const { editableAgents, savedIds, lockedAgentNames, hasConnectedAgent } = useMemo(() => {
    const agents = data?.results ?? [];
    const canEdit = isEditable(canManageAgents);
    const editable = agents.filter(canEdit);
    const connected = agents.filter((agent) => hasAiIndex(agent, aiIndexId));
    return {
      editableAgents: editable,
      savedIds: editable.filter((agent) => hasAiIndex(agent, aiIndexId)).map(({ id }) => id),
      lockedAgentNames: connected.filter((agent) => !canEdit(agent)).map(getAgentName),
      hasConnectedAgent: connected.length > 0,
    };
  }, [data, aiIndexId, canManageAgents]);

  const selectedIds = draftIds ?? savedIds;
  const selectedIdSet = new Set(selectedIds);
  const changedAgents = editableAgents.filter(
    (agent) => hasAiIndex(agent, aiIndexId) !== selectedIdSet.has(agent.id)
  );

  const disabledReason: ChatAgentsDisabledReason | undefined = !isMemoryEnabled
    ? 'memoryOff'
    : !isExperimentalEnabled
      ? 'experimentalFeaturesOff'
      : undefined;

  const save = async (): Promise<boolean> => {
    if (changedAgents.length === 0) {
      return true;
    }
    setIsSaving(true);
    const results = await Promise.allSettled(
      changedAgents.map(async (agent) => {
        const path = `${AGENT_BUILDER_AGENTS_PATH}/${encodeURIComponent(agent.id)}`;
        // Read the agent again: the list may be older than a change made in Agent Builder.
        const fresh = await http.get<AgentBuilderAgent>(path);
        const current = fresh.configuration.ai_indices ?? [];
        const shouldHave = selectedIdSet.has(agent.id);
        if (current.includes(aiIndexId) === shouldHave) {
          return fresh;
        }
        const aiIndices = shouldHave
          ? [...current, aiIndexId]
          : current.filter((id) => id !== aiIndexId);
        // Only `ai_indices` is sent: the update merges configuration keys and keeps the rest.
        return http.put<AgentBuilderAgent>(path, {
          body: JSON.stringify({ configuration: { ai_indices: aiIndices } }),
        });
      })
    );
    setIsSaving(false);

    const updated = new Map<string, AgentBuilderAgent>();
    const failedNames: string[] = [];
    results.forEach((result, i) => {
      if (result.status === 'fulfilled') {
        updated.set(result.value.id, result.value);
      } else {
        failedNames.push(getAgentName(changedAgents[i]));
      }
    });

    queryClient.setQueryData<ListAgentBuilderAgentsResponse>(queryKey, (previous) =>
      previous
        ? { results: previous.results.map((agent) => updated.get(agent.id) ?? agent) }
        : previous
    );

    if (failedNames.length > 0) {
      // The draft stays, so the user can try the failed agents again.
      notifications.toasts.addDanger({ title: getSaveErrorText(failedNames) });
      return false;
    }

    setDraft(undefined);
    notifications.toasts.addSuccess(saveSuccessText);
    return true;
  };

  return {
    isAvailable,
    disabledReason,
    options: editableAgents.map((agent) => ({ id: agent.id, name: getAgentName(agent) })),
    selectedIds,
    setSelectedIds: (ids) => setDraft({ aiIndexId, ids }),
    lockedAgentNames,
    hasConnectedAgent,
    hasChanges: changedAgents.length > 0,
    isLoading: isAvailable && enabled && isLoading,
    isSaving,
    error: error ?? undefined,
    save,
  };
};
