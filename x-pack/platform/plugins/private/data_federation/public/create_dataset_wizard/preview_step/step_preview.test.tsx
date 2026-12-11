/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { getESQLAdHocDataview } from '@kbn/esql-utils';

import { DATASET_PREVIEW_QUERY } from './dataset_preview';
import { StepPreview, type StepPreviewProps } from './step_preview';

jest.mock('@kbn/esql-utils', () => ({
  ...jest.requireActual('@kbn/esql-utils'),
  getESQLAdHocDataview: jest.fn(),
}));

const mockEsqlDataGridProps = jest.fn();

jest.mock('@kbn/esql-datagrid/public', () => ({
  ESQLDataGrid: (props: { rows: unknown[] }) => {
    mockEsqlDataGridProps(props);
    return <div data-test-subj="mockEsqlDataGrid">{props.rows.length} rows</div>;
  },
}));

const getESQLAdHocDataviewMock = getESQLAdHocDataview as jest.MockedFunction<
  typeof getESQLAdHocDataview
>;

const esql = jest.fn();
const dataViews = {};
const http = {};

const StepPreviewWithProviders = (props: Partial<StepPreviewProps>) => (
  <EuiProvider>
    <I18nProvider>
      <KibanaContextProvider services={{ data: { search: { esql }, dataViews }, http }}>
        <StepPreview
          isPreviewRequested
          onPreviewRequest={jest.fn()}
          isExpanded={false}
          onToggleExpanded={jest.fn()}
          {...props}
        />
      </KibanaContextProvider>
    </I18nProvider>
  </EuiProvider>
);

const renderStep = (props: Partial<StepPreviewProps> = {}) =>
  render(<StepPreviewWithProviders {...props} />);

const toResponse = (values: unknown[][]) => ({
  rawResponse: { columns: [{ name: 'message', type: 'keyword' }], values },
  requestParams: { query: DATASET_PREVIEW_QUERY },
});

const mockResults = (values: unknown[][]) => {
  esql.mockResolvedValue(toResponse(values));
  getESQLAdHocDataviewMock.mockResolvedValue(
    {} as unknown as Awaited<ReturnType<typeof getESQLAdHocDataview>>
  );
};

describe('StepPreview', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('asks the user to run the preview before querying the dataset', async () => {
    const onPreviewRequest = jest.fn();
    renderStep({ isPreviewRequested: false, onPreviewRequest });

    expect(screen.getByRole('heading', { name: 'Preview results (optional)' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Shows the first 10 rows read from your dataset using the current configuration.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByTestId('createDatasetWizardPreviewRefreshButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('createDatasetWizardPreviewLoading')).not.toBeInTheDocument();
    expect(esql).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('createDatasetWizardPreviewRunButton'));

    expect(onPreviewRequest).toHaveBeenCalledTimes(1);
    expect(esql).not.toHaveBeenCalled();
  });

  it('runs the preview once it has been requested', async () => {
    mockResults([['hello']]);
    const { rerender } = renderStep({ isPreviewRequested: false });

    rerender(<StepPreviewWithProviders isPreviewRequested />);

    expect(await screen.findByTestId('mockEsqlDataGrid')).toHaveTextContent('1 rows');
    expect(esql).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('createDatasetWizardPreviewRunButton')).not.toBeInTheDocument();
    expect(screen.getByTestId('createDatasetWizardPreviewRefreshButton')).toBeInTheDocument();
  });

  it('describes what the preview shows', async () => {
    mockResults([['hello']]);
    renderStep();

    expect(
      screen.getByText(
        'Shows the first 10 rows read from your dataset using the current configuration.'
      )
    ).toBeInTheDocument();
    await screen.findByTestId('mockEsqlDataGrid');
  });

  it('runs the preview query the same way the ES|QL views preview does', async () => {
    mockResults([['hello']]);
    renderStep();

    expect(screen.getByTestId('createDatasetWizardPreviewLoading')).toBeInTheDocument();
    expect(await screen.findByTestId('mockEsqlDataGrid')).toHaveTextContent('1 rows');

    expect(esql).toHaveBeenCalledWith(
      { query: DATASET_PREVIEW_QUERY, columnMetadata: true },
      { abortSignal: expect.any(AbortSignal) }
    );
    expect(getESQLAdHocDataviewMock).toHaveBeenCalledWith(
      expect.objectContaining({
        dataViewsService: dataViews,
        http,
        query: DATASET_PREVIEW_QUERY,
      })
    );
  });

  it('shows one row per field and one column per document in the transposed view', async () => {
    mockResults([['hello'], ['world']]);
    renderStep({ view: 'transposed' });

    expect(await screen.findByTestId('createDatasetWizardPreviewTransposedGrid')).toBeVisible();
    expect(screen.queryByTestId('mockEsqlDataGrid')).not.toBeInTheDocument();
    expect(screen.getByText('message')).toBeInTheDocument();
    expect(screen.getByText('Document 1')).toBeInTheDocument();
    expect(screen.getByText('Document 2')).toBeInTheDocument();
  });

  it('shows one document at a time and pages between documents in the document view', async () => {
    mockResults([['hello'], ['world']]);
    renderStep({ view: 'document' });

    expect(await screen.findByTestId('createDatasetWizardPreviewDocument')).toBeVisible();
    expect(screen.queryByTestId('mockEsqlDataGrid')).not.toBeInTheDocument();
    expect(screen.getByText('message')).toBeInTheDocument();
    expect(screen.getByText('hello')).toBeInTheDocument();
    expect(screen.queryByText('world')).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('pagination-button-next'));

    expect(screen.getByText('world')).toBeInTheDocument();
    expect(screen.queryByText('hello')).not.toBeInTheDocument();
  });

  it('filters the fields of a document by name in the document view', async () => {
    mockResults([['hello']]);
    renderStep({ view: 'document' });
    await screen.findByTestId('createDatasetWizardPreviewDocument');

    await userEvent.type(screen.getByTestId('createDatasetWizardPreviewDocumentSearch'), 'nope');

    expect(screen.queryByText('message')).not.toBeInTheDocument();

    await userEvent.clear(screen.getByTestId('createDatasetWizardPreviewDocumentSearch'));
    await userEvent.type(screen.getByTestId('createDatasetWizardPreviewDocumentSearch'), 'MESS');

    expect(screen.getByText('message')).toBeInTheDocument();
  });

  it('re-runs the preview query when Refresh is clicked', async () => {
    mockResults([['hello']]);
    renderStep();
    expect(await screen.findByTestId('mockEsqlDataGrid')).toHaveTextContent('1 rows');

    esql.mockResolvedValue(toResponse([['hello'], ['world']]));
    await userEvent.click(screen.getByTestId('createDatasetWizardPreviewRefreshButton'));

    expect(esql).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('2 rows')).toBeInTheDocument();
  });

  it('keeps showing the previous results while a refresh is running', async () => {
    mockResults([['hello']]);
    renderStep();
    await screen.findByTestId('mockEsqlDataGrid');

    esql.mockReturnValue(new Promise(() => {}));
    await userEvent.click(screen.getByTestId('createDatasetWizardPreviewRefreshButton'));

    expect(screen.getByTestId('mockEsqlDataGrid')).toHaveTextContent('1 rows');
    expect(screen.queryByTestId('createDatasetWizardPreviewLoading')).not.toBeInTheDocument();
  });

  it('restores the grid from the persisted state and reports changes back', async () => {
    mockResults([['hello']]);
    const gridState = { columns: ['message'], rowsPerPage: 25 };
    const onGridStateChange = jest.fn();
    renderStep({ gridState, onGridStateChange });

    await screen.findByTestId('mockEsqlDataGrid');
    expect(mockEsqlDataGridProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ initialState: gridState, onStateChange: onGridStateChange })
    );
  });

  it('says so when the query returns no rows', async () => {
    mockResults([]);
    renderStep();

    expect(await screen.findByTestId('createDatasetWizardPreviewNoResults')).toBeInTheDocument();
  });

  it('shows the error when the query fails', async () => {
    esql.mockRejectedValue(new Error('Unknown index [kibana_sample_data_ecommerce]'));
    getESQLAdHocDataviewMock.mockResolvedValue(
      {} as unknown as Awaited<ReturnType<typeof getESQLAdHocDataview>>
    );
    renderStep();

    expect(await screen.findByTestId('createDatasetWizardPreviewError')).toHaveTextContent(
      'Unknown index [kibana_sample_data_ecommerce]'
    );
  });
});
