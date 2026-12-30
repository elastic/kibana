/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { of } from 'rxjs';
import type { AgentBuilderAgent } from './use_agent_builder_agents';
import { useChatAgents } from './use_chat_agents';

jest.mock('./use_memory_enabled');

const { useMemoryEnabled } = jest.requireMock('./use_memory_enabled');

const AI_INDEX_ID = 'support';

const agent = (
  id: string,
  {
    aiIndices = [],
    canEdit = true,
    readonly = false,
  }: Partial<{
    aiIndices: string[];
    canEdit: boolean;
    readonly: boolean;
  }> = {}
): AgentBuilderAgent => ({
  id,
  name: `Agent ${id}`,
  readonly,
  permissions: { update_agent: canEdit },
  configuration: { ai_indices: aiIndices },
});

const AGENTS: AgentBuilderAgent[] = [
  agent('connected', { aiIndices: ['other', AI_INDEX_ID] }),
  agent('free', { aiIndices: ['other'] }),
  agent('shared', { aiIndices: [AI_INDEX_ID], canEdit: false }),
  agent('builtin', { readonly: true }),
];

const LIST_PATH = '/api/agent_builder/agents';

const setup = ({
  agents = AGENTS,
  serverAgents = agents,
  canReadAgentBuilder = true,
  canManageAgents = true,
  isExperimentalEnabled = true,
}: Partial<{
  /** What the agent list returns. */
  agents: AgentBuilderAgent[];
  /** What reading one agent returns, when it changed after the list loaded. */
  serverAgents: AgentBuilderAgent[];
  canReadAgentBuilder: boolean;
  canManageAgents: boolean;
  isExperimentalEnabled: boolean;
}> = {}) => {
  const core = coreMock.createStart();
  core.application.capabilities = {
    ...core.application.capabilities,
    agentBuilder: { show: canReadAgentBuilder, manageAgents: canManageAgents },
  };
  core.settings.client.get.mockReturnValue(isExperimentalEnabled);
  core.settings.client.get$.mockReturnValue(of(isExperimentalEnabled));
  const findAgent = (path: unknown) => {
    const id = decodeURIComponent(String(path).split('/').pop() ?? '');
    return serverAgents.find((item) => item.id === id);
  };
  core.http.get.mockImplementation((async (path: unknown) =>
    path === LIST_PATH ? { results: agents } : findAgent(path)) as typeof core.http.get);
  core.http.put.mockImplementation((async (path: unknown, options?: { body?: unknown }) => {
    const { configuration } = JSON.parse(String(options?.body));
    return { ...findAgent(path), configuration };
  }) as typeof core.http.put);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const hook = renderHook(({ aiIndexId }) => useChatAgents(aiIndexId), {
    initialProps: { aiIndexId: AI_INDEX_ID },
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>
        <KibanaContextProvider services={core}>{children}</KibanaContextProvider>
      </QueryClientProvider>
    ),
  });
  return { core, ...hook };
};

const putBodies = (core: ReturnType<typeof setup>['core']) =>
  (core.http.put.mock.calls as unknown as Array<[string, { body: string }]>).map(
    ([path, { body }]) => [path, JSON.parse(body)]
  );

describe('useChatAgents', () => {
  beforeEach(() => {
    useMemoryEnabled.mockReturnValue(true);
  });

  it('offers only agents the user can edit, and picks the ones with this AI index', async () => {
    const { result } = setup();

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.isAvailable).toBe(true);
    expect(result.current.options.map(({ id }) => id)).toEqual(['connected', 'free']);
    expect(result.current.selectedIds).toEqual(['connected']);
    expect(result.current.lockedAgentNames).toEqual(['Agent shared']);
    expect(result.current.hasConnectedAgent).toBe(true);
    expect(result.current.hasChanges).toBe(false);
    expect(result.current.disabledReason).toBeUndefined();
  });

  it('saves only the changed agents and only their AI index list', async () => {
    const { result, core } = setup();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => result.current.setSelectedIds(['free']));
    expect(result.current.hasChanges).toBe(true);

    let isSaved = false;
    await act(async () => {
      isSaved = await result.current.save();
    });

    expect(isSaved).toBe(true);
    expect(putBodies(core)).toEqual([
      ['/api/agent_builder/agents/connected', { configuration: { ai_indices: ['other'] } }],
      ['/api/agent_builder/agents/free', { configuration: { ai_indices: ['other', AI_INDEX_ID] } }],
    ]);
    expect(result.current.selectedIds).toEqual(['free']);
    expect(result.current.hasChanges).toBe(false);
    expect(core.notifications.toasts.addSuccess).toHaveBeenCalled();
  });

  it('builds the new list from the agent as it is now, not from the older agent list', async () => {
    const { result, core } = setup({
      serverAgents: AGENTS.map((item) =>
        item.id === 'free' ? agent('free', { aiIndices: ['other', 'added-meanwhile'] }) : item
      ),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => result.current.setSelectedIds(['connected', 'free']));
    await act(async () => {
      await result.current.save();
    });

    expect(putBodies(core)).toEqual([
      [
        '/api/agent_builder/agents/free',
        { configuration: { ai_indices: ['other', 'added-meanwhile', AI_INDEX_ID] } },
      ],
    ]);
  });

  it('sends nothing for an agent that got the AI index meanwhile', async () => {
    const { result, core } = setup({
      serverAgents: AGENTS.map((item) =>
        item.id === 'free' ? agent('free', { aiIndices: [AI_INDEX_ID] }) : item
      ),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => result.current.setSelectedIds(['connected', 'free']));
    let isSaved = false;
    await act(async () => {
      isSaved = await result.current.save();
    });

    expect(isSaved).toBe(true);
    expect(core.http.put).not.toHaveBeenCalled();
    expect(result.current.hasChanges).toBe(false);
  });

  it('starts fresh on another AI index, without the unsaved picks of the first one', async () => {
    const { result, rerender } = setup();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => result.current.setSelectedIds(['free']));
    rerender({ aiIndexId: 'other' });

    expect(result.current.selectedIds).toEqual(['connected', 'free']);
    expect(result.current.hasChanges).toBe(false);
  });

  it('names the agents that failed and keeps their change', async () => {
    const { result, core } = setup();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    core.http.put.mockRejectedValueOnce(new Error('Forbidden'));

    act(() => result.current.setSelectedIds(['connected', 'free']));
    let isSaved = true;
    await act(async () => {
      isSaved = await result.current.save();
    });

    expect(isSaved).toBe(false);
    expect(core.notifications.toasts.addDanger).toHaveBeenCalledWith({
      title: 'Unable to update agent Agent free',
    });
    expect(result.current.selectedIds).toEqual(['connected', 'free']);
    expect(result.current.hasChanges).toBe(true);
  });

  it('offers no agents without the manage agents privilege, and names the ones with this AI index', async () => {
    const { result } = setup({ canManageAgents: false });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.isAvailable).toBe(true);
    expect(result.current.options).toEqual([]);
    expect(result.current.selectedIds).toEqual([]);
    expect(result.current.lockedAgentNames).toEqual(['Agent connected', 'Agent shared']);
    expect(result.current.hasConnectedAgent).toBe(true);
  });

  it('is not available without Agent Builder access, and loads no agents', () => {
    const { result, core } = setup({ canReadAgentBuilder: false });

    expect(result.current.isAvailable).toBe(false);
    expect(result.current.isLoading).toBe(false);
    expect(core.http.get).not.toHaveBeenCalled();
  });

  it.each([
    ['memoryOff', { isMemoryEnabled: false, isExperimentalEnabled: true }],
    ['experimentalFeaturesOff', { isMemoryEnabled: true, isExperimentalEnabled: false }],
  ])('is disabled with %s', async (reason, { isMemoryEnabled, isExperimentalEnabled }) => {
    useMemoryEnabled.mockReturnValue(isMemoryEnabled);
    const { result } = setup({ isExperimentalEnabled });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.disabledReason).toBe(reason);
  });
});
