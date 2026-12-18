/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, type ReactNode } from 'react';
import { EuiEmptyPrompt, EuiIcon, EuiLoadingSpinner } from '@elastic/eui';
import type { ESQLDataGridState } from '@kbn/esql-datagrid/public';

import { createDatasetWizardStrings } from '../create_dataset_wizard_i18n';
import {
  getMinScrollAreaStyles,
  passThroughStyles,
  scrollAreaBorderStyles,
  scrollAreaStyles,
} from '../fill_height_styles';
import type { PreviewView } from '../mapping_step/prototype_layout_menu';
import { PreviewErrorPrompt } from '../preview_error_prompt';
import { PrototypeErrorPrompt } from '../prototype_error_prompt';
import type { DatasetWizardStepId } from '../types';
import { DocumentDatasetPreview } from './document_dataset_preview';
import { TransposedDatasetPreview } from './transposed_dataset_preview';
import type { DatasetPreviewState } from './use_dataset_preview';

const LazyEsqlDataGrid = React.lazy(async () => {
  const { ESQLDataGrid } = await import('@kbn/esql-datagrid/public');
  return { default: ESQLDataGrid };
});

const LoadingPrompt = ({ dataTestSubj }: { dataTestSubj: string }) => (
  <EuiEmptyPrompt
    data-test-subj={dataTestSubj}
    color="transparent"
    icon={<EuiLoadingSpinner size="l" />}
    paddingSize="m"
    titleSize="xs"
    title={<h2>{createDatasetWizardStrings.previewLoadingTitle}</h2>}
  />
);

export interface DatasetPreviewProps {
  preview: DatasetPreviewState;
  gridState?: ESQLDataGridState;
  /** Extra controls rendered in the grid toolbar. */
  toolbarControls?: ReactNode;
  view?: PreviewView;
  onGridStateChange?: (state: ESQLDataGridState) => void;
  /** Prototype only: dataset format named by the simulated parse error. */
  format?: string;
  /** Prototype only: lets a simulated error send the user to the step that fixes it. */
  onNavigate?: (stepId: DatasetWizardStepId) => void;
}

export const DatasetPreview = ({
  preview: { isLoading, error, simulatedError, result },
  gridState,
  toolbarControls,
  view = 'table',
  onGridStateChange,
  format,
  onNavigate,
}: DatasetPreviewProps) => {
  if (isLoading && !result) {
    return <LoadingPrompt dataTestSubj="createDatasetWizardPreviewLoading" />;
  }

  if (simulatedError) {
    return (
      <PrototypeErrorPrompt
        errorId={simulatedError}
        format={format}
        onNavigate={(stepId) => onNavigate?.(stepId)}
        testSubjPrefix="createDatasetWizardPreviewSimulatedError"
      />
    );
  }

  if (error) {
    return <PreviewErrorPrompt error={error} dataTestSubj="createDatasetWizardPreviewError" />;
  }

  if (!result || result.rows.length === 0) {
    return (
      <EuiEmptyPrompt
        data-test-subj="createDatasetWizardPreviewNoResults"
        color="transparent"
        icon={<EuiIcon type="magnify" size="l" color="subdued" aria-hidden />}
        paddingSize="m"
        titleSize="xs"
        title={<h2>{createDatasetWizardStrings.previewNoResultsTitle}</h2>}
        body={<p>{createDatasetWizardStrings.previewNoResultsDescription}</p>}
      />
    );
  }

  if (view === 'document') {
    return (
      <div data-test-subj="createDatasetWizardPreviewGrid" css={passThroughStyles}>
        <DocumentDatasetPreview result={result} />
      </div>
    );
  }

  if (view === 'transposed') {
    return (
      <div data-test-subj="createDatasetWizardPreviewGrid" css={passThroughStyles}>
        <TransposedDatasetPreview result={result} toolbarControls={toolbarControls} />
      </div>
    );
  }

  return (
    <div
      data-test-subj="createDatasetWizardPreviewGrid"
      // The grid scrolls inside this wrapper, which takes the height left in the wizard content;
      // the border marks where the scrolling area ends.
      css={[scrollAreaStyles, getMinScrollAreaStyles(result.rows.length), scrollAreaBorderStyles]}
    >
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
