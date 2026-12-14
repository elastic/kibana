/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { getESQLAdHocDataview } from '@kbn/esql-utils';

import { SAMPLE_PREVIEW_QUERY, SAMPLE_PREVIEW_ROWS } from '../preview_step/sample_preview_data';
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

const renderPreview = () =>
  render(
    <EuiProvider>
      <I18nProvider>
        <KibanaContextProvider services={{ data: { dataViews }, http }}>
          <DatasetPreview />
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
    expect(await screen.findByTestId('mockEsqlDataGrid')).toHaveTextContent(
      `${SAMPLE_PREVIEW_ROWS.length} rows`
    );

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
});
