/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { getESQLAdHocDataview } from '@kbn/esql-utils';

import { SAMPLE_PREVIEW_QUERY, SAMPLE_PREVIEW_ROWS } from './sample_preview_data';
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

const dataViews = {};
const http = {};

const StepPreviewWithProviders = (props: Partial<StepPreviewProps>) => (
  <EuiProvider>
    <I18nProvider>
      <KibanaContextProvider services={{ data: { dataViews }, http }}>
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

const sampleRowCount = `${SAMPLE_PREVIEW_ROWS.length} rows`;

describe('StepPreview', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getESQLAdHocDataviewMock.mockResolvedValue(
      {} as unknown as Awaited<ReturnType<typeof getESQLAdHocDataview>>
    );
  });

  it('asks the user to run the preview before loading it', async () => {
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
    expect(getESQLAdHocDataviewMock).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('createDatasetWizardPreviewRunButton'));

    expect(onPreviewRequest).toHaveBeenCalledTimes(1);
    expect(getESQLAdHocDataviewMock).not.toHaveBeenCalled();
  });

  it('runs the preview once it has been requested', async () => {
    const { rerender } = renderStep({ isPreviewRequested: false });

    rerender(<StepPreviewWithProviders isPreviewRequested />);

    expect(await screen.findByTestId('mockEsqlDataGrid')).toHaveTextContent(sampleRowCount);
    expect(screen.queryByTestId('createDatasetWizardPreviewRunButton')).not.toBeInTheDocument();
    expect(screen.getByTestId('createDatasetWizardPreviewRefreshButton')).toBeInTheDocument();
  });

  it('describes what the preview shows', async () => {
    renderStep();

    expect(
      screen.getByText(
        'Shows the first 10 rows read from your dataset using the current configuration.'
      )
    ).toBeInTheDocument();
    await screen.findByTestId('mockEsqlDataGrid');
  });

  it('previews bundled sample data without querying Elasticsearch', async () => {
    renderStep();

    expect(screen.getByTestId('createDatasetWizardPreviewLoading')).toBeInTheDocument();
    expect(await screen.findByTestId('mockEsqlDataGrid')).toHaveTextContent(sampleRowCount);

    expect(getESQLAdHocDataviewMock).toHaveBeenCalledWith(
      expect.objectContaining({ dataViewsService: dataViews, query: SAMPLE_PREVIEW_QUERY })
    );
    expect(getESQLAdHocDataviewMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ http: expect.anything() })
    );
  });

  it('shows one row per field and one column per document in the transposed view', async () => {
    renderStep({ view: 'transposed' });

    expect(await screen.findByTestId('createDatasetWizardPreviewTransposedGrid')).toBeVisible();
    expect(screen.queryByTestId('mockEsqlDataGrid')).not.toBeInTheDocument();
    expect(screen.getByText('customer_full_name')).toBeInTheDocument();
    expect(screen.getByText('Document 1')).toBeInTheDocument();
    expect(screen.getByText('Document 2')).toBeInTheDocument();
  });

  it('shows one document at a time and pages between documents in the document view', async () => {
    renderStep({ view: 'document' });

    expect(await screen.findByTestId('createDatasetWizardPreviewDocument')).toBeVisible();
    expect(screen.queryByTestId('mockEsqlDataGrid')).not.toBeInTheDocument();
    expect(screen.getByText('customer_full_name')).toBeInTheDocument();
    expect(screen.getByText('Eddie Underwood')).toBeInTheDocument();
    expect(screen.queryByText('Mary Bailey')).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('pagination-button-next'));

    expect(screen.getByText('Mary Bailey')).toBeInTheDocument();
    expect(screen.queryByText('Eddie Underwood')).not.toBeInTheDocument();
  });

  it('filters the fields of a document by name in the document view', async () => {
    renderStep({ view: 'document' });
    await screen.findByTestId('createDatasetWizardPreviewDocument');

    await userEvent.type(screen.getByTestId('createDatasetWizardPreviewDocumentSearch'), 'nope');

    expect(screen.queryByText('customer_full_name')).not.toBeInTheDocument();

    await userEvent.clear(screen.getByTestId('createDatasetWizardPreviewDocumentSearch'));
    await userEvent.type(screen.getByTestId('createDatasetWizardPreviewDocumentSearch'), 'FULL');

    expect(screen.getByText('customer_full_name')).toBeInTheDocument();
  });

  it.each(['transposed', 'document'] as const)(
    'shows the field type in a tooltip when hovering a field token in the %s view',
    async (view) => {
      const { container } = renderStep({ view });
      await screen.findByText('order_date');

      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

      // order_date is the first field, so its token is the first one rendered.
      const firstToken = container.querySelector('.kbnFieldIcon');
      expect(firstToken).toBeInTheDocument();
      await userEvent.hover(firstToken as Element);

      expect(await screen.findByRole('tooltip')).toHaveTextContent('Date');
    }
  );

  it('reloads the preview when Refresh is clicked', async () => {
    renderStep();
    expect(await screen.findByTestId('mockEsqlDataGrid')).toHaveTextContent(sampleRowCount);
    expect(getESQLAdHocDataviewMock).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByTestId('createDatasetWizardPreviewRefreshButton'));

    await waitFor(() => expect(getESQLAdHocDataviewMock).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(sampleRowCount)).toBeInTheDocument();
  });

  it('keeps showing the previous results while a refresh is running', async () => {
    renderStep();
    await screen.findByTestId('mockEsqlDataGrid');

    getESQLAdHocDataviewMock.mockReturnValue(new Promise(() => {}));
    await userEvent.click(screen.getByTestId('createDatasetWizardPreviewRefreshButton'));

    expect(screen.getByTestId('mockEsqlDataGrid')).toHaveTextContent(sampleRowCount);
    expect(screen.queryByTestId('createDatasetWizardPreviewLoading')).not.toBeInTheDocument();
  });

  it('restores the grid from the persisted state and reports changes back', async () => {
    const gridState = { columns: ['customer_full_name'], rowsPerPage: 25 };
    const onGridStateChange = jest.fn();
    renderStep({ gridState, onGridStateChange });

    await screen.findByTestId('mockEsqlDataGrid');
    expect(mockEsqlDataGridProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ initialState: gridState, onStateChange: onGridStateChange })
    );
  });

  it('shows the error when the preview fails to load', async () => {
    getESQLAdHocDataviewMock.mockRejectedValue(new Error('Unable to create the data view'));
    renderStep();

    expect(await screen.findByTestId('createDatasetWizardPreviewError')).toHaveTextContent(
      'Unable to create the data view'
    );
  });
});
