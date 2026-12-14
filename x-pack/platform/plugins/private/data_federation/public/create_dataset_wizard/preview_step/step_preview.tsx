/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiButton,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';

import { createDatasetWizardStrings } from '../create_dataset_wizard_i18n';
import { DatasetPreview, type DatasetPreviewProps } from './dataset_preview';
import { SAMPLE_PREVIEW_QUERY } from './sample_preview_data';
import type { PreviewView } from '../mapping_step/prototype_layout_menu';
import { useDatasetPreview } from './use_dataset_preview';

export interface StepPreviewProps
  extends Pick<DatasetPreviewProps, 'gridState' | 'onGridStateChange'> {
  /** The preview only queries the dataset once the user has asked for it. */
  isPreviewRequested: boolean;
  onPreviewRequest: () => void;
  /** Whether the table is widened beyond the wizard's content width to the full page width. */
  isExpanded: boolean;
  onToggleExpanded: () => void;
  /** Prototype-only switch between documents as rows (table) and documents as columns. */
  view?: PreviewView;
}

// Breaks the table out of the centered wizard column to the page container width (`cqw`), leaving
// the stepper, header and navigation buttons untouched.
const expandedTableStyles = css({
  inlineSize: '100cqw',
  marginInline: 'calc(50% - 50cqw)',
});

export function StepPreview({
  gridState,
  isPreviewRequested,
  onGridStateChange,
  onPreviewRequest,
  isExpanded,
  onToggleExpanded,
  view = 'table',
}: StepPreviewProps) {
  const preview = useDatasetPreview(SAMPLE_PREVIEW_QUERY, isPreviewRequested);
  const { isLoading, refresh } = preview;
  // The document view is a narrow reading column, so it has nothing to expand.
  const isExpandable = view !== 'document';
  const expandLabel = isExpanded
    ? createDatasetWizardStrings.previewCollapseButton
    : createDatasetWizardStrings.previewExpandButton;

  return (
    <div data-test-subj="createDatasetWizardPreviewStep">
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="m">
            <h2>{createDatasetWizardStrings.previewStepTitle}</h2>
          </EuiTitle>
        </EuiFlexItem>
        {isPreviewRequested && (
          <EuiFlexItem grow={false}>
            <EuiButton
              color="text"
              data-test-subj="createDatasetWizardPreviewRefreshButton"
              iconType="refresh"
              isLoading={isLoading}
              onClick={refresh}
              size="s"
            >
              {createDatasetWizardStrings.previewRefreshButton}
            </EuiButton>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="xs" />
      <EuiText size="s" color="subdued">
        <p>{createDatasetWizardStrings.previewStepDescription}</p>
      </EuiText>
      <EuiSpacer size="m" />
      {isPreviewRequested ? (
        <div css={isExpanded && isExpandable ? expandedTableStyles : undefined}>
          <DatasetPreview
            preview={preview}
            view={view}
            gridState={gridState}
            onGridStateChange={onGridStateChange}
            toolbarControls={
              <EuiToolTip content={expandLabel} disableScreenReaderOutput>
                <EuiButtonIcon
                  aria-label={expandLabel}
                  color="text"
                  data-test-subj="createDatasetWizardPreviewExpandButton"
                  iconType={isExpanded ? 'minimize' : 'maximize'}
                  onClick={onToggleExpanded}
                  size="xs"
                />
              </EuiToolTip>
            }
          />
        </div>
      ) : (
        <EuiButton data-test-subj="createDatasetWizardPreviewRunButton" onClick={onPreviewRequest}>
          {createDatasetWizardStrings.previewRunButton}
        </EuiButton>
      )}
    </div>
  );
}
