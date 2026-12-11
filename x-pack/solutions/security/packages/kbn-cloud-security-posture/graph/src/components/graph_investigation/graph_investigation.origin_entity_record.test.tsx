/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { euid, getBuiltInEntityDefinition } from '@kbn/entity-store/common/euid_helpers';
import { useEntityStoreEuidApi } from '@kbn/entity-store/public';
import { GraphInvestigation } from './graph_investigation';
import type { GraphInvestigationProps } from './graph_investigation';
import {
  KibanaReactStorybookDecorator,
  ReactQueryStorybookDecorator,
} from '../../../.storybook/decorators';
import { mockDataView } from '../mock/data_view.mock';
import { singleActorMockData } from '../mock/use_fetch_graph_data.mock';
import { useFetchGraphData } from '../../hooks/use_fetch_graph_data';
import {
  emitEntityFilterToggle,
  isEntityFilterActiveForScope,
  isFilterActiveForScope,
} from '../filters/filter_store';

jest.mock('@kbn/entity-store/public', () => ({
  ...jest.requireActual('@kbn/entity-store/public'),
  useEntityStoreEuidApi: jest.fn(),
}));

jest.mock('@kbn/unified-search-plugin/public', () => ({
  ...jest.requireActual('@kbn/unified-search-plugin/public'),
  SearchBar: () => null,
}));

jest.mock('../../hooks/use_fetch_graph_data', () => ({ useFetchGraphData: jest.fn() }));

jest.mock('../constants', () => ({
  ...jest.requireActual('../constants'),
  ONLY_RENDER_VISIBLE_ELEMENTS: false,
}));

jest.mock('react-use/lib/useSessionStorage', () => jest.fn().mockReturnValue([true, jest.fn()]));

const mockUseEuidApi = useEntityStoreEuidApi as jest.Mock;
const mockUseFetchGraphData = useFetchGraphData as jest.Mock;

const ORIGIN_ENTITY_ID = 'host:server1';
const originEntityRecord = { host: { id: 'server1' } };

let scopeCounter = 0;

const renderGraph = (initialState: Partial<GraphInvestigationProps['initialState']> = {}) => {
  scopeCounter += 1;
  const scopeId = `origin-entity-record-${scopeCounter}`;
  const props: GraphInvestigationProps = {
    // Filter state is shared per scope, so every render gets its own.
    scopeId,
    initialState: {
      dataView: mockDataView,
      entityIds: [{ id: ORIGIN_ENTITY_ID, isOrigin: true }],
      timeRange: { from: 'now-30d', to: 'now' },
      ...initialState,
    },
  };
  const Graph = () =>
    useMemo(() => KibanaReactStorybookDecorator(() => <GraphInvestigation {...props} />), []);
  const Providers = () => useMemo(() => ReactQueryStorybookDecorator(Graph), []);

  const result = render(
    <IntlProvider locale="en">
      <Providers />
    </IntlProvider>,
    { legacyRoot: true }
  );
  return { ...result, scopeId };
};

// A new object on every call, so the graph sees fresh data the way a refetch delivers it.
const buildDataWithOriginNode = () => ({
  ...singleActorMockData,
  nodes: [
    ...singleActorMockData.nodes,
    {
      id: ORIGIN_ENTITY_ID,
      color: 'primary',
      kind: 'entity',
      icon: 'storage',
      label: 'server1',
      tag: 'Host',
      documentsData: [
        {
          id: ORIGIN_ENTITY_ID,
          type: 'entity',
          entity: {
            availableInEntityStore: true,
            engine_type: 'host',
            sourceFields: { 'host.id': 'server1' },
          },
        },
      ],
    },
  ],
});

const requests = () => mockUseFetchGraphData.mock.calls.map(([params]) => params);
const enabledRequests = () => requests().filter(({ options }) => options?.enabled !== false);
const hasEntityFilter = ({ req }: { req: { query: { esQuery?: unknown } } }) =>
  JSON.stringify(req.query.esQuery ?? {}).includes('server1');

describe('GraphInvestigation with the origin entity record', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseEuidApi.mockReturnValue({ euid, getBuiltInEntityDefinition });
    mockUseFetchGraphData.mockReturnValue({
      isLoading: false,
      isFetching: false,
      isError: false,
      error: undefined,
      data: singleActorMockData,
      refresh: jest.fn(),
    });
  });

  it("holds the first request until the entity's filters are set", async () => {
    renderGraph({ originEntityRecord });

    await waitFor(() => expect(enabledRequests().length).toBeGreaterThan(0));
    expect(requests()[0].options.enabled).toBe(false);
    expect(enabledRequests().every(hasEntityFilter)).toBe(true);
  });

  it('pins the origin entity in the first request', async () => {
    renderGraph({ originEntityRecord });

    await waitFor(() => expect(enabledRequests().length).toBeGreaterThan(0));
    expect(enabledRequests()[0].req.query.pinnedIds).toEqual([ORIGIN_ENTITY_ID]);
  });

  it('keeps waiting while the EUID API has not loaded', () => {
    mockUseEuidApi.mockReturnValue(null);

    renderGraph({ originEntityRecord });

    expect(enabledRequests()).toHaveLength(0);
  });

  it('does not wait when it has no record', () => {
    mockUseEuidApi.mockReturnValue(null);

    renderGraph();

    expect(enabledRequests().length).toBeGreaterThan(0);
  });

  it('does not wait when it is opened from events', () => {
    mockUseEuidApi.mockReturnValue(null);

    renderGraph({ originEntityRecord, originEventIds: [{ id: 'event-1', isAlert: false }] });

    expect(enabledRequests().length).toBeGreaterThan(0);
  });

  it("activates the origin entity's actor and target filters in its own scope", async () => {
    const { scopeId } = renderGraph({ originEntityRecord });

    await waitFor(() => expect(enabledRequests().length).toBeGreaterThan(0));

    expect(isEntityFilterActiveForScope(scopeId, `${ORIGIN_ENTITY_ID}|actor`)).toBe(true);
    expect(isEntityFilterActiveForScope(scopeId, `${ORIGIN_ENTITY_ID}|target`)).toBe(true);
  });

  it("does not activate filters in another graph's scope", async () => {
    const { scopeId: seededScopeId } = renderGraph({ originEntityRecord });
    const { scopeId: otherScopeId } = renderGraph();

    await waitFor(() => expect(enabledRequests().length).toBeGreaterThan(0));

    expect(isEntityFilterActiveForScope(seededScopeId, `${ORIGIN_ENTITY_ID}|actor`)).toBe(true);
    expect(isEntityFilterActiveForScope(otherScopeId, `${ORIGIN_ENTITY_ID}|actor`)).toBe(false);
    expect(isEntityFilterActiveForScope(otherScopeId, `${ORIGIN_ENTITY_ID}|target`)).toBe(false);
  });

  describe('without a record', () => {
    const mockGraphData = (data: unknown) =>
      mockUseFetchGraphData.mockReturnValue({
        isLoading: false,
        isFetching: false,
        isError: false,
        error: undefined,
        data,
        refresh: jest.fn(),
      });

    it("seeds the origin's filters from its node when there is no record", async () => {
      // Another graph that never receives the origin node.
      const { scopeId: otherScopeId } = renderGraph();
      mockGraphData(buildDataWithOriginNode());
      const { scopeId } = renderGraph();

      await waitFor(() =>
        expect(isEntityFilterActiveForScope(scopeId, `${ORIGIN_ENTITY_ID}|actor`)).toBe(true)
      );
      expect(isEntityFilterActiveForScope(scopeId, `${ORIGIN_ENTITY_ID}|target`)).toBe(true);
      expect(isEntityFilterActiveForScope(otherScopeId, `${ORIGIN_ENTITY_ID}|actor`)).toBe(false);
      expect(isEntityFilterActiveForScope(otherScopeId, `${ORIGIN_ENTITY_ID}|target`)).toBe(false);
    });

    it('does not seed from the node before the EUID API loads', async () => {
      mockUseEuidApi.mockReturnValue(null);
      mockGraphData(buildDataWithOriginNode());

      const { scopeId } = renderGraph();

      await waitFor(() => expect(enabledRequests().length).toBeGreaterThan(0));
      expect(isEntityFilterActiveForScope(scopeId, `${ORIGIN_ENTITY_ID}|actor`)).toBe(false);
      expect(isEntityFilterActiveForScope(scopeId, `${ORIGIN_ENTITY_ID}|target`)).toBe(false);
      // Without the EUID API the seeding would fall back to plain identity-field filters, which
      // are not entity-keyed: check them too, or the guard could be removed unnoticed.
      expect(isFilterActiveForScope(scopeId, 'host.id', 'server1')).toBe(false);
      expect(isFilterActiveForScope(scopeId, 'host.target.id', 'server1')).toBe(false);
    });
  });

  it('does not add back a chip the user removed', async () => {
    const { scopeId } = renderGraph({ originEntityRecord });
    const actorKey = `${ORIGIN_ENTITY_ID}|actor`;

    await waitFor(() => expect(isEntityFilterActiveForScope(scopeId, actorKey)).toBe(true));

    // The origin node arrives in new data after the user removed the chip.
    mockUseFetchGraphData.mockReturnValue({
      isLoading: false,
      isFetching: false,
      isError: false,
      error: undefined,
      data: buildDataWithOriginNode(),
      refresh: jest.fn(),
    });
    act(() => {
      emitEntityFilterToggle(scopeId, actorKey, {}, 'hide');
    });

    await waitFor(() => expect(isEntityFilterActiveForScope(scopeId, actorKey)).toBe(false));
    // The node-based effect saw the new data, and the target chip is untouched.
    expect(
      mockUseFetchGraphData.mock.results.some(
        ({ value }) => value.data.nodes.length === buildDataWithOriginNode().nodes.length
      )
    ).toBe(true);
    expect(isEntityFilterActiveForScope(scopeId, `${ORIGIN_ENTITY_ID}|target`)).toBe(true);
  });
});
