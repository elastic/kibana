/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { AIConnector } from '@kbn/inference-connectors';
import { useLoadConnectors } from '@kbn/inference-connectors';
import { useAgentModel } from '../agents/use_agent_model';
import { useConnectorSelection } from './use_connector_selection';
import { useModelSupportsImages } from './use_model_supports_images';

jest.mock('@kbn/inference-connectors', () => ({ useLoadConnectors: jest.fn() }));
jest.mock('../agents/use_agent_model', () => ({ useAgentModel: jest.fn() }));
jest.mock('./use_connector_selection', () => ({ useConnectorSelection: jest.fn() }));
jest.mock('../use_conversation', () => ({ useAgentId: () => 'agent-1' }));
jest.mock('../use_kibana', () => ({
  useKibana: () => ({ services: { http: {}, settings: {} } }),
}));

const createConnector = (id: string, properties?: string[]): AIConnector =>
  ({
    id,
    name: id,
    metadata: properties ? { heuristics: { properties } } : undefined,
  }) as AIConnector;

const connectors: AIConnector[] = [
  createConnector('lightning', ['multilingual', 'reasoning']),
  createConnector('super-vl', ['multilingual', 'multimodal']),
  createConnector('custom'),
];

const mockSelection = (selectedConnector?: string) =>
  jest.mocked(useConnectorSelection).mockReturnValue({
    selectedConnector,
    selectConnector: jest.fn(),
    defaultConnectorOnly: false,
  });

const mockAgentModel = (connectorId?: string) =>
  jest.mocked(useAgentModel).mockReturnValue({
    isLoading: false,
    isLocked: connectorId !== undefined,
    connectorId,
  });

describe('useModelSupportsImages', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useLoadConnectors).mockReturnValue({ data: connectors } as never);
    mockAgentModel(undefined);
  });

  it('returns false when the selected model lists no multimodal property', () => {
    mockSelection('lightning');
    expect(renderHook(() => useModelSupportsImages()).result.current).toBe(false);
  });

  it('returns true when the selected model is multimodal', () => {
    mockSelection('super-vl');
    expect(renderHook(() => useModelSupportsImages()).result.current).toBe(true);
  });

  it('returns true when the selected model has no metadata', () => {
    mockSelection('custom');
    expect(renderHook(() => useModelSupportsImages()).result.current).toBe(true);
  });

  it('returns true while the connectors are loading', () => {
    jest.mocked(useLoadConnectors).mockReturnValue({ data: undefined } as never);
    mockSelection('lightning');
    expect(renderHook(() => useModelSupportsImages()).result.current).toBe(true);
  });

  it("uses the agent's own model instead of the selected one", () => {
    mockSelection('super-vl');
    mockAgentModel('lightning');
    expect(renderHook(() => useModelSupportsImages()).result.current).toBe(false);
  });
});
