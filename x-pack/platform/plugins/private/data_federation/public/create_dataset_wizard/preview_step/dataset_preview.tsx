/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, type ReactNode } from 'react';
import { EuiEmptyPrompt, EuiLoadingSpinner } from '@elastic/eui';
import type { ESQLDataGridState } from '@kbn/esql-datagrid/public';

import { createDatasetWizardStrings } from '../create_dataset_wizard_i18n';
import type { PreviewView } from '../mapping_step/prototype_layout_menu';
import { DocumentDatasetPreview } from './document_dataset_preview';
import { TransposedDatasetPreview } from './transposed_dataset_preview';
import type { DatasetPreviewState } from './use_dataset_preview';

/** The dataset does not exist until the wizard submits, so the preview runs a fixed query. */
const PREVIEW_MAX_HEIGHT = 500;

export const DATASET_PREVIEW_QUERY = 'FROM kibana_sample_data_ecommerce | LIMIT 10';

const LazyEsqlDataGrid = React.lazy(async () => {
  const { ESQLDataGrid } = await import('@kbn/esql-datagrid/public');
  return { default: ESQLDataGrid };
});

const LoadingPrompt = ({ dataTestSubj }: { dataTestSubj: string }) => (
  <EuiEmptyPrompt
    data-test-subj={dataTestSubj}
    icon={<EuiLoadingSpinner size="l" />}
    title={<h4>{createDatasetWizardStrings.previewLoadingTitle}</h4>}
    titleSize="xs"
  />
);

export interface DatasetPreviewProps {
  preview: DatasetPreviewState;
  gridState?: ESQLDataGridState;
  /** Extra controls rendered in the grid toolbar. */
  toolbarControls?: ReactNode;
  view?: PreviewView;
  onGridStateChange?: (state: ESQLDataGridState) => void;
}

export const DatasetPreview = ({
  preview: { isLoading, error, result },
  gridState,
  toolbarControls,
  view = 'table',
  onGridStateChange,
}: DatasetPreviewProps) => {
  if (isLoading && !result) {
    return <LoadingPrompt dataTestSubj="createDatasetWizardPreviewLoading" />;
  }

  if (error) {
    return (
      <EuiEmptyPrompt
        color="danger"
        data-test-subj="createDatasetWizardPreviewError"
        iconType="error"
        title={<h4>{createDatasetWizardStrings.previewErrorTitle}</h4>}
        titleSize="xs"
        body={<p>{error.message}</p>}
      />
    );
  }

  if (!result || result.rows.length === 0) {
    return (
      <EuiEmptyPrompt
        data-test-subj="createDatasetWizardPreviewNoResults"
        iconType="magnify"
        title={<h4>{createDatasetWizardStrings.previewNoResultsTitle}</h4>}
        titleSize="xs"
        body={<p>{createDatasetWizardStrings.previewNoResultsDescription}</p>}
      />
    );
  }

  if (view === 'document') {
    return (
      <div data-test-subj="createDatasetWizardPreviewGrid">
        <DocumentDatasetPreview result={result} maxHeight={PREVIEW_MAX_HEIGHT} />
      </div>
    );
  }

  if (view === 'transposed') {
    return (
      <div data-test-subj="createDatasetWizardPreviewGrid">
        <TransposedDatasetPreview
          result={result}
          toolbarControls={toolbarControls}
          maxHeight={PREVIEW_MAX_HEIGHT}
        />
      </div>
    );
  }

  return (
    <div data-test-subj="createDatasetWizardPreviewGrid">
      <Suspense fallback={<LoadingPrompt dataTestSubj="createDatasetWizardPreviewGridLoading" />}>
        <LazyEsqlDataGrid
          additionalToolbarControls={toolbarControls}
          columns={result.columns}
          controlColumnIds={['openDetails']}
          dataView={result.dataView}
          flyoutType="overlay"
          fitColumnsToHeaders
          initialRowHeight={0}
          initialState={gridState}
          isColumnActionsEnabled={false}
          isPaginationEnabled={false}
          isTableView
          maxHeight={PREVIEW_MAX_HEIGHT}
          onStateChange={onGridStateChange}
          query={result.query}
          rows={result.rows}
          showColumnTokens
          showDefaultToolbarControls={false}
          showColumnTokenTooltips
          showOpenInDiscoverLink={false}
        />
      </Suspense>
    </div>
  );
};
