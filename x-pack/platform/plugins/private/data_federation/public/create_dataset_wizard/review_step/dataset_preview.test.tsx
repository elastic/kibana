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

import { SAMPLE_PREVIEW_QUERY } from '../preview_step/sample_preview_data';
import { DatasetPreview } from './dataset_preview';

jest.mock('@kbn/esql-utils', () => ({
  ...jest.requireActual('@kbn/esql-utils'),
  getESQLAdHocDataview: jest.fn(),
}));

jest.mock('@kbn/esql-datagrid/public', () => ({
  ESQLDataGrid: ({ rows }: { rows: unknown[] }) => (
    <div data-test-subj="mockEsqlDataGrid">{rows.length} rows</div>
  ),
}));

const getESQLAdHocDataviewMock = getESQLAdHocDataview as jest.MockedFunction<
  typeof getESQLAdHocDataview
>;

const dataViews = {};
const http = {};

const renderPreview = (props: React.ComponentProps<typeof DatasetPreview> = {}) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <KibanaContextProvider services={{ data: { dataViews }, http }}>
          <DatasetPreview {...props} />
        </KibanaContextProvider>
      </I18nProvider>
    </EuiProvider>
  );

describe('DatasetPreview', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getESQLAdHocDataviewMock.mockResolvedValue(
      {} as unknown as Awaited<ReturnType<typeof getESQLAdHocDataview>>
    );
  });

  it('previews bundled sample data without querying Elasticsearch', async () => {
    renderPreview();

    expect(screen.getByTestId('createDatasetWizardReviewPreviewLoading')).toBeInTheDocument();
    expect(await screen.findByTestId('mockEsqlDataGrid')).toHaveTextContent('10 rows');

    expect(getESQLAdHocDataviewMock).toHaveBeenCalledWith(
      expect.objectContaining({ dataViewsService: dataViews, query: SAMPLE_PREVIEW_QUERY })
    );
    expect(getESQLAdHocDataviewMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ http: expect.anything() })
    );
  });

  it('shows the error when the preview fails to load', async () => {
    getESQLAdHocDataviewMock.mockRejectedValue(new Error('Unable to create the data view'));
    renderPreview();

    expect(await screen.findByTestId('createDatasetWizardReviewPreviewError')).toHaveTextContent(
      'Unable to create the data view'
    );
  });
  it('shows the type and reason of an Elasticsearch error thrown while loading the preview', async () => {
    getESQLAdHocDataviewMock.mockRejectedValue(
      Object.assign(new Error('security_exception'), {
        body: {
          statusCode: 403,
          attributes: {
            error: {
              type: 'security_exception',
              reason:
                'action [indices:data/read/esql] is unauthorized for user [elastic_user] ' +
                'with effective roles [viewer] on indices [logs-dataset], this action is ' +
                'granted by the index privileges [read,all]',
            },
          },
        },
      })
    );
    renderPreview();

    expect(await screen.findByTestId('createDatasetWizardReviewPreviewError')).toBeInTheDocument();
    expect(screen.getByTestId('createDatasetWizardReviewPreviewErrorDetail')).toHaveTextContent(
      'action [indices:data/read/esql] is unauthorized for user [elastic_user]'
    );
    expect(screen.getByTestId('createDatasetWizardReviewPreviewErrorType')).toHaveTextContent(
      'Elasticsearch error: security_exception (status 403)'
    );
  });

  it('shows the Elasticsearch reason of a simulated error', async () => {
    renderPreview({
      simulatedError: { scenario: 'no_data', onNavigate: jest.fn() },
      format: 'csv',
    });

    await screen.findByTestId(
      'createDatasetWizardReviewPreviewSimulatedError-no_data',
      {},
      {
        timeout: 3000,
      }
    );
    expect(
      screen.getByTestId('createDatasetWizardReviewPreviewSimulatedErrorDetail').textContent
    ).toContain('Unknown index [s3://acme-logs/web/*.csv]');
  });

  it('shows a simulated error without a retry button and links to the step that fixes it', async () => {
    const onNavigate = jest.fn();
    renderPreview({ simulatedError: { scenario: 'parse_error', onNavigate }, format: 'parquet' });

    const prompt = await screen.findByTestId(
      'createDatasetWizardReviewPreviewSimulatedError-parse_error',
      {},
      { timeout: 3000 }
    );
    expect(prompt).toHaveTextContent("Files couldn't be read as Parquet");

    expect(
      screen.queryByTestId('createDatasetWizardReviewPreviewSimulatedErrorRetry')
    ).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByTestId('createDatasetWizardReviewPreviewSimulatedErrorReviewSettings')
    );
    expect(onNavigate).toHaveBeenCalledWith('settings');
    expect(getESQLAdHocDataviewMock).not.toHaveBeenCalled();
  });
});
