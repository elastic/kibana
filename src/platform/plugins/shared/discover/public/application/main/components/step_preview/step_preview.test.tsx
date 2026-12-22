/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';
import { dataViewMock } from '@kbn/discover-utils/src/__mocks__';
import type { StepPreviewHost } from '@kbn/esql-browser';
import { getQuerySteps } from '@kbn/esql-utils';
import { renderWithKibanaRenderContext } from '@kbn/test-jest-helpers';
import type { UnifiedDataTableProps } from '@kbn/unified-data-table';
import { createEsqlDataSource } from '../../../../../common/data_sources';
import { getDiscoverInternalStateMock } from '../../../../__mocks__/discover_state.mock';
import { createDiscoverServicesMock } from '../../../../__mocks__/services';
import { DiscoverToolkitTestProvider } from '../../../../__mocks__/test_provider';
import { createEsqlSource } from '../../data_fetching/create_esql_source';
import { internalStateActions, selectAllTabs } from '../../state_management/redux';
import { FindRowsDropOutButton, StepPreview, useCurrentStepPreview, useStepPreviewHost } from '.';

jest.mock('../../data_fetching/create_esql_source', () => ({ createEsqlSource: jest.fn() }));

const mockDataTable = jest.fn();
jest.mock('@kbn/unified-data-table', () => ({
  ...jest.requireActual('@kbn/unified-data-table'),
  UnifiedDataTable: (props: UnifiedDataTableProps) => {
    mockDataTable(props);
    return <div data-test-subj="stepPreviewTable">{props.columns.join(',')}</div>;
  },
}));

const query = 'FROM logs | WHERE a > 1 | STATS c = COUNT(*) | SORT c';
const steps = getQuerySteps(query);

const buildResponse = (rows: Array<Record<string, number>>) => ({
  rawResponse: { columns: [], values: [] },
  datatable: {
    type: 'datatable',
    columns: Object.keys(rows[0] ?? {}).map((name) => ({
      id: name,
      name,
      meta: { type: 'number' },
    })),
    rows,
  },
});

const setup = async ({ esql = query }: { esql?: string } = {}) => {
  const services = createDiscoverServicesMock();
  const toolkit = getDiscoverInternalStateMock({ services, persistedDataViews: [dataViewMock] });
  await toolkit.initializeTabs();
  const tabId = toolkit.getCurrentTab().id;
  await toolkit.initializeSingleTab({ tabId, skipWaitForDataFetching: true });
  toolkit.internalState.dispatch(
    internalStateActions.updateAppState({
      tabId,
      appState: { dataSource: createEsqlDataSource(), query: { esql } },
    })
  );

  const search = services.data.search.esql as jest.Mock;
  search.mockReset();
  search.mockResolvedValue(buildResponse([{ a: 2 }]));

  const hostRef: { current?: StepPreviewHost } = {};
  const TestApp = () => {
    hostRef.current = useStepPreviewHost();
    const preview = useCurrentStepPreview();
    return preview ? <StepPreview preview={preview} /> : <FindRowsDropOutButton />;
  };
  renderWithKibanaRenderContext(
    <DiscoverToolkitTestProvider toolkit={toolkit}>
      <TestApp />
    </DiscoverToolkitTestProvider>
  );
  // The URL is written after the state changed, which updates the state once more.
  await act(() => new Promise((resolve) => setTimeout(resolve)));

  return {
    services,
    toolkit,
    tabId,
    search,
    hostRef,
    openPreview: (activeIndex: number) =>
      act(async () => hostRef.current?.onPreview({ query, steps, activeIndex })),
  };
};

const getLastTableProps = (): UnifiedDataTableProps => mockDataTable.mock.calls.at(-1)[0];

describe('step preview', () => {
  beforeEach(() => {
    mockDataTable.mockClear();
    jest.mocked(createEsqlSource).mockResolvedValue(createMockEsqlSource());
  });

  it('shows the rows of the step the editor asks for, and tells the editor which one it is', async () => {
    const { hostRef, openPreview } = await setup();
    expect(hostRef.current?.active).toBeUndefined();

    await openPreview(1);

    expect(await screen.findByTestId('stepPreviewTable')).toHaveTextContent('a');
    expect(screen.getByTestId('esqlStepPreviewPosition')).toHaveTextContent('Step 2 of 4: WHERE');
    expect(screen.getByTestId('esqlStepPreviewRowCount')).toHaveTextContent('1 row');
    expect(hostRef.current?.active).toEqual({ query, index: 1 });
  });

  it('does not show the extra row that tells there are more', async () => {
    const { search, openPreview } = await setup();
    search.mockResolvedValue(
      buildResponse(Array.from({ length: 11 }, (_, index) => ({ a: index })))
    );

    await openPreview(1);
    await screen.findByTestId('stepPreviewTable');

    expect(getLastTableProps().rows).toHaveLength(10);
    expect(screen.getByTestId('esqlStepPreviewRowCount')).toHaveTextContent('10+ rows');
  });

  it('starts every step with its own columns, also after the user changed them', async () => {
    const { search, openPreview } = await setup();
    search.mockResolvedValue(buildResponse([{ a: 1, b: 2 }]));
    await openPreview(1);
    expect(await screen.findByTestId('stepPreviewTable')).toHaveTextContent('a,b');

    act(() => getLastTableProps().onSetColumns(['b'], false));
    expect(screen.getByTestId('stepPreviewTable')).toHaveTextContent(/^b$/);

    search.mockResolvedValue(buildResponse([{ c: 7 }]));
    await userEvent.click(screen.getByTestId('esqlStepPreviewNext'));

    await waitFor(() => expect(screen.getByTestId('stepPreviewTable')).toHaveTextContent(/^c$/));
    expect(screen.getByTestId('esqlStepPreviewPosition')).toHaveTextContent('Step 3 of 4: STATS');
  });

  it('goes back to the results', async () => {
    const { hostRef, openPreview } = await setup();
    await openPreview(1);

    await userEvent.click(screen.getByTestId('esqlStepPreviewClose'));

    expect(screen.queryByTestId('discoverStepPreview')).not.toBeInTheDocument();
    expect(hostRef.current?.active).toBeUndefined();
  });

  it('continues with the query up to the step in a new tab', async () => {
    const { toolkit, openPreview } = await setup();
    await openPreview(1);

    await userEvent.click(screen.getByTestId('esqlStepPreviewContinueInNewTab'));

    await waitFor(() => expect(selectAllTabs(toolkit.internalState.getState())).toHaveLength(2));
    const newTab = selectAllTabs(toolkit.internalState.getState())[1];
    expect(newTab.label).toBe('WHERE');
    expect(newTab.appState.query).toEqual({ esql: steps[1].query });
  });

  it('is out of date once the query is edited, without running or closing', async () => {
    const { toolkit, tabId, search, openPreview } = await setup();
    await openPreview(1);
    expect(screen.queryByTestId('esqlStepPreviewOutOfDate')).not.toBeInTheDocument();

    act(() => {
      toolkit.internalState.dispatch(
        internalStateActions.updateAppState({
          tabId,
          appState: { query: { esql: `${query} DESC` } },
        })
      );
    });

    expect(await screen.findByTestId('esqlStepPreviewOutOfDate')).toBeInTheDocument();
    expect(screen.getByTestId('stepPreviewTable')).toBeInTheDocument();
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('shows the error of a step that failed', async () => {
    const { search, openPreview } = await setup();
    search.mockRejectedValue(new Error('Unknown column [a]'));

    await openPreview(1);

    expect(await screen.findByText('Unknown column [a]')).toBeInTheDocument();
    expect(screen.queryByTestId('stepPreviewTable')).not.toBeInTheDocument();
  });

  it('says so when no rows are left after the step', async () => {
    const { search, openPreview } = await setup();
    search.mockResolvedValue(buildResponse([]));

    await openPreview(1);

    expect(await screen.findByTestId('discoverStepPreviewNoRows')).toBeInTheDocument();
  });

  describe('Find where rows drop out', () => {
    it('opens the last step that still has rows', async () => {
      const { search } = await setup();
      search.mockImplementation(async ({ query: esql }: { query: string }) =>
        buildResponse(esql.includes('STATS') ? [] : [{ a: 1 }])
      );

      await userEvent.click(screen.getByTestId('discoverNoResultsFindRowsDropOut'));

      expect(await screen.findByTestId('esqlStepPreviewPosition')).toHaveTextContent(
        'Step 2 of 4: WHERE'
      );
      expect(await screen.findByTestId('stepPreviewTable')).toBeInTheDocument();
    });

    it('is not offered for a query with one command', async () => {
      await setup({ esql: 'FROM logs' });

      expect(screen.queryByTestId('discoverNoResultsFindRowsDropOut')).not.toBeInTheDocument();
    });

    it('tells when the steps could not be checked', async () => {
      const { services, search } = await setup();
      search.mockRejectedValue(new Error('Request timed out'));

      await userEvent.click(screen.getByTestId('discoverNoResultsFindRowsDropOut'));

      await waitFor(() =>
        expect(services.toastNotifications.addDanger).toHaveBeenCalledWith(
          expect.objectContaining({ text: 'Request timed out' })
        )
      );
      expect(screen.getByTestId('discoverNoResultsFindRowsDropOut')).toBeEnabled();
    });
  });
});
