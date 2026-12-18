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

import { SAMPLE_PREVIEW_QUERY } from './sample_preview_data';
import type { SimulatedErrorControls, SimulatedErrorId } from '../prototype_error_states';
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
      <KibanaContextProvider
        services={{
          data: { dataViews },
          http,
          docLinks: {
            links: { dataFederation: { grantReadAccess: 'https://docs.example/grant' } },
          },
        }}
      >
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

const sampleRowCount = '10 rows';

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
    expect(screen.getByText('Document 10')).toBeInTheDocument();
    expect(screen.queryByText('Document 11')).not.toBeInTheDocument();
    // The header row plus one row for each of the 50 fields.
    expect(screen.getAllByRole('row')).toHaveLength(51);
    expect(screen.getByText('geoip.location')).toBeInTheDocument();
    expect(screen.getByText('loyalty_points')).toBeInTheDocument();
  });

  it('shows one document at a time and pages between documents in the document view', async () => {
    renderStep({ view: 'document' });

    expect(await screen.findByTestId('createDatasetWizardPreviewDocument')).toBeVisible();
    expect(screen.queryByTestId('mockEsqlDataGrid')).not.toBeInTheDocument();
    expect(screen.getByText('customer_full_name')).toBeInTheDocument();
    expect(screen.getByText('Eddie Underwood')).toBeInTheDocument();
    expect(screen.queryByText('Mary Bailey')).not.toBeInTheDocument();
    // The header row plus one row for each of the 50 fields of the document.
    expect(screen.getAllByRole('row')).toHaveLength(51);
    expect(screen.getByLabelText('Document pagination')).toHaveTextContent('1 of 10');

    await userEvent.click(screen.getByTestId('pagination-button-next'));

    expect(screen.getByText('Mary Bailey')).toBeInTheDocument();
    expect(screen.queryByText('Eddie Underwood')).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('pagination-button-last'));

    expect(screen.getByText('Pia Walters')).toBeVisible();
    expect(screen.getAllByRole('row')).toHaveLength(51);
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
  it('shows the type and reason of an Elasticsearch error thrown while loading the preview', async () => {
    getESQLAdHocDataviewMock.mockRejectedValue(
      Object.assign(new Error('verification_exception'), {
        statusCode: 400,
        attributes: {
          error: {
            type: 'verification_exception',
            reason: 'Found 1 problem\nline 1:6: Unknown index [logs-dataset]',
          },
        },
      })
    );
    renderStep();

    expect(await screen.findByTestId('createDatasetWizardPreviewError')).toBeInTheDocument();
    expect(screen.getByTestId('createDatasetWizardPreviewErrorDetail')).toHaveTextContent(
      'Found 1 problem line 1:6: Unknown index [logs-dataset]'
    );
    expect(screen.getByTestId('createDatasetWizardPreviewErrorType')).toHaveTextContent(
      'Elasticsearch error: verification_exception (status 400)'
    );
    expect(screen.queryByTestId('createDatasetWizardPreviewErrorResponse')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('createDatasetWizardPreviewErrorResponseToggle')
    ).not.toBeInTheDocument();
  });

  describe('simulated errors', () => {
    const SIMULATED_TIMEOUT = { timeout: 3000 };

    const makeControls = (
      scenario: SimulatedErrorControls['scenario']
    ): SimulatedErrorControls => ({ scenario, onNavigate: jest.fn() });

    const findPrompt = (id: SimulatedErrorId) =>
      screen.findByTestId(`createDatasetWizardPreviewSimulatedError-${id}`, {}, SIMULATED_TIMEOUT);

    it.each([
      ['no_data', 'No files found', 'csv'],
      ['access_denied', 'Access denied', 'csv'],
      ['unreachable', "Can't reach the data source", 'csv'],
      ['parse_error', "Files couldn't be read as Parquet", 'parquet'],
      ['unknown', 'Something went wrong', 'csv'],
    ] as const)('shows the %s error in place of the results', async (id, title, format) => {
      renderStep({ simulatedError: makeControls(id), format });

      expect(await findPrompt(id)).toHaveTextContent(title);
      expect(screen.queryByTestId('mockEsqlDataGrid')).not.toBeInTheDocument();
      expect(screen.queryByTestId('createDatasetWizardPreviewError')).not.toBeInTheDocument();
      expect(getESQLAdHocDataviewMock).not.toHaveBeenCalled();
    });

    it.each([
      ['no_data', 'csv', 'Found 1 problem\nline 1:6: Unknown index [s3://acme-logs/web/*.csv]'],
      ['no_data', 'parquet', 'Unknown index [s3://acme-logs/web/*.parquet]'],
      ['access_denied', 'csv', 'Status Code: 403; Error Code: AccessDenied'],
      ['unreachable', 'csv', 'Unable to execute HTTP request: Connect to'],
      ['parse_error', 'csv', 'line 4 has 7 fields but the header has 6'],
      ['parse_error', 'parquet', 'is not a Parquet file. Expected magic number at tail'],
      ['unknown', 'csv', 'unexpected state while reading external source'],
    ] as const)(
      'shows the Elasticsearch reason of the %s error for %s as the message',
      async (id, format, reason) => {
        renderStep({ simulatedError: makeControls(id), format });

        await findPrompt(id);
        const detail = screen.getByTestId('createDatasetWizardPreviewSimulatedErrorDetail');
        expect(detail.textContent).toContain(reason);
      }
    );

    it.each([
      ['no_data', 'Elasticsearch error: verification_exception (status 400)'],
      ['access_denied', 'Elasticsearch error: security_exception (status 403)'],
      ['unreachable', 'Elasticsearch error: sdk_client_exception (status 500)'],
      ['parse_error', 'Elasticsearch error: illegal_argument_exception (status 400)'],
      ['unknown', 'Elasticsearch error: illegal_state_exception (status 500)'],
    ] as const)('shows the type and status of the %s error', async (id, label) => {
      renderStep({ simulatedError: makeControls(id) });

      await findPrompt(id);
      expect(screen.getByTestId('createDatasetWizardPreviewSimulatedErrorType')).toHaveTextContent(
        label
      );
    });

    it('shows neither a remediation paragraph nor the full response, like Discover', async () => {
      renderStep({ simulatedError: makeControls('no_data') });

      const prompt = await findPrompt('no_data');
      expect(prompt).not.toHaveTextContent('Check the dataset path and file pattern');
      expect(prompt).not.toHaveTextContent('Full error response');
      expect(
        screen.queryByTestId('createDatasetWizardPreviewSimulatedErrorResponse')
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('createDatasetWizardPreviewSimulatedErrorResponseToggle')
      ).not.toBeInTheDocument();
    });

    it('points the access denied error at the data source permissions docs', async () => {
      renderStep({ simulatedError: makeControls('access_denied') });

      await findPrompt('access_denied');
      expect(
        screen.getByTestId('createDatasetWizardPreviewSimulatedErrorPermissionsLink')
      ).toHaveAttribute('href', 'https://docs.example/grant');
    });

    it('has no retry button, as the Refresh button above the results re-runs the preview', async () => {
      renderStep({ simulatedError: makeControls('unreachable') });
      await findPrompt('unreachable');

      expect(
        screen.queryByTestId('createDatasetWizardPreviewSimulatedErrorRetry')
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('createDatasetWizardPreviewRefreshButton')).toBeInTheDocument();
    });

    it('keeps failing when refreshing while the error is still selected', async () => {
      renderStep({ simulatedError: makeControls('unreachable') });
      await findPrompt('unreachable');

      await userEvent.click(screen.getByTestId('createDatasetWizardPreviewRefreshButton'));

      expect(await screen.findByTestId('createDatasetWizardPreviewLoading')).toBeInTheDocument();
      expect(await findPrompt('unreachable')).toBeInTheDocument();
    });

    it('runs again and loads the results once the error is switched off', async () => {
      const { rerender } = renderStep({ simulatedError: makeControls('access_denied') });
      await findPrompt('access_denied');

      rerender(<StepPreviewWithProviders simulatedError={makeControls('none')} />);

      expect(await screen.findByTestId('mockEsqlDataGrid')).toHaveTextContent(sampleRowCount);
      expect(
        screen.queryByTestId('createDatasetWizardPreviewSimulatedError-access_denied')
      ).not.toBeInTheDocument();
    });

    it('sends the user to the step that can fix the error', async () => {
      const noData = makeControls('no_data');
      const { unmount } = renderStep({ simulatedError: noData });
      await findPrompt('no_data');
      await userEvent.click(
        screen.getByTestId('createDatasetWizardPreviewSimulatedErrorCheckPath')
      );
      expect(noData.onNavigate).toHaveBeenCalledWith('dataset');
      unmount();

      const denied = makeControls('access_denied');
      const { unmount: unmountDenied } = renderStep({ simulatedError: denied });
      await findPrompt('access_denied');
      await userEvent.click(
        screen.getByTestId('createDatasetWizardPreviewSimulatedErrorEditDataSource')
      );
      expect(denied.onNavigate).toHaveBeenCalledWith('dataset');
      unmountDenied();

      const parse = makeControls('parse_error');
      renderStep({ simulatedError: parse });
      await findPrompt('parse_error');
      await userEvent.click(
        screen.getByTestId('createDatasetWizardPreviewSimulatedErrorReviewSettings')
      );
      expect(parse.onNavigate).toHaveBeenCalledWith('settings');
    });

    it('still shows the message of a real error while no error is simulated', async () => {
      getESQLAdHocDataviewMock.mockRejectedValue(new Error('Unable to create the data view'));
      renderStep({ simulatedError: makeControls('none') });

      expect(await screen.findByTestId('createDatasetWizardPreviewError')).toHaveTextContent(
        'Unable to create the data view'
      );
    });
  });
});
