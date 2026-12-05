/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { render, waitFor } from '@testing-library/react';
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
  const props: GraphInvestigationProps = {
    // Filter state is shared per scope, so every render gets its own.
    scopeId: `origin-entity-record-${scopeCounter}`,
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

  return render(
    <IntlProvider locale="en">
      <Providers />
    </IntlProvider>,
    { legacyRoot: true }
  );
};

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
});
