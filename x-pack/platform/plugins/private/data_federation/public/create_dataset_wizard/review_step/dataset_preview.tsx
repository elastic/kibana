/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense } from 'react';
import { EuiEmptyPrompt, EuiIcon, EuiLoadingSpinner } from '@elastic/eui';

import { createDatasetWizardStrings } from '../create_dataset_wizard_i18n';
import { SAMPLE_PREVIEW_QUERY } from '../preview_step/sample_preview_data';
import { PreviewErrorPrompt } from '../preview_error_prompt';
import { PrototypeErrorPrompt } from '../prototype_error_prompt';
import type { SimulatedErrorControls } from '../prototype_error_states';
import { useDatasetPreview } from './use_dataset_preview';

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
  /** Prototype only: the mock load error picked from the app header menu. */
  simulatedError?: SimulatedErrorControls;
  /** Prototype only: dataset format named by the simulated parse error. */
  format?: string;
}

export const DatasetPreview = ({ simulatedError, format }: DatasetPreviewProps) => {
  const {
    isLoading,
    error,
    simulatedError: simulatedErrorId,
    result,
  } = useDatasetPreview(SAMPLE_PREVIEW_QUERY, simulatedError?.scenario);

  if (isLoading) {
    return <LoadingPrompt dataTestSubj="createDatasetWizardReviewPreviewLoading" />;
  }

  if (simulatedErrorId) {
    return (
      <PrototypeErrorPrompt
        errorId={simulatedErrorId}
        format={format}
        onNavigate={(stepId) => simulatedError?.onNavigate(stepId)}
        testSubjPrefix="createDatasetWizardReviewPreviewSimulatedError"
      />
    );
  }

  if (error) {
    return (
      <PreviewErrorPrompt error={error} dataTestSubj="createDatasetWizardReviewPreviewError" />
    );
  }

  if (!result || result.rows.length === 0) {
    return (
      <EuiEmptyPrompt
        data-test-subj="createDatasetWizardReviewPreviewNoResults"
        color="transparent"
        icon={<EuiIcon type="magnify" size="l" color="subdued" aria-hidden />}
        paddingSize="m"
        titleSize="xs"
        title={<h2>{createDatasetWizardStrings.previewNoResultsTitle}</h2>}
        body={<p>{createDatasetWizardStrings.previewNoResultsDescription}</p>}
      />
    );
  }

  return (
    <div data-test-subj="createDatasetWizardReviewPreviewGrid">
      <Suspense
        fallback={<LoadingPrompt dataTestSubj="createDatasetWizardReviewPreviewGridLoading" />}
      >
        <LazyEsqlDataGrid
          columns={result.columns}
          controlColumnIds={['openDetails']}
          dataView={result.dataView}
          flyoutType="overlay"
          initialRowHeight={0}
          isTableView
          query={result.query}
          rows={result.rows}
        />
      </Suspense>
    </div>
  );
};
