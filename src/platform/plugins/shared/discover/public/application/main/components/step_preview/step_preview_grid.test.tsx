/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { screen } from '@testing-library/react';
import { createMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';
import { dataViewMock } from '@kbn/discover-utils/src/__mocks__';
import { renderWithKibanaRenderContext } from '@kbn/test-jest-helpers';
import { getDiscoverInternalStateMock } from '../../../../__mocks__/discover_state.mock';
import { createDiscoverServicesMock } from '../../../../__mocks__/services';
import { DiscoverToolkitTestProvider } from '../../../../__mocks__/test_provider';
import { internalStateActions } from '../../state_management/redux';
import { StepPreviewGrid } from './step_preview_grid';

// Renders the real table on purpose, because it needs more around it than its props.
describe('StepPreviewGrid', () => {
  it('renders the rows of the step in the data table', async () => {
    const toolkit = getDiscoverInternalStateMock({
      services: createDiscoverServicesMock(),
      persistedDataViews: [dataViewMock],
    });
    await toolkit.initializeTabs();
    const tabId = toolkit.getCurrentTab().id;
    await toolkit.initializeSingleTab({ tabId, skipWaitForDataFetching: true });
    toolkit.internalState.dispatch(
      internalStateActions.setDataView({ tabId, dataView: dataViewMock })
    );

    renderWithKibanaRenderContext(
      <DiscoverToolkitTestProvider toolkit={toolkit}>
        <h2 id="title">Rows after the step</h2>
        <StepPreviewGrid
          stepQuery="FROM logs | STATS requests = COUNT(*)"
          result={{
            records: [{ id: '1', raw: {}, flattened: { requests: 42 } }],
            dataSource: createMockEsqlSource(
              [{ name: 'requests', type: 'number', source: 'esql-result' }],
              [{ id: 'requests', name: 'requests', meta: { type: 'number' } }]
            ),
            addedColumns: [],
          }}
          isLoading={false}
          ariaLabelledBy="title"
        />
      </DiscoverToolkitTestProvider>
    );

    expect(await screen.findByTestId('dataGridHeaderCell-requests')).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();
  });
});
