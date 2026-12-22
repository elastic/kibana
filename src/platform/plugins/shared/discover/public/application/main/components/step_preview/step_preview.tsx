/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import {
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiScreenReaderOnly,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { ErrorCallout } from '@kbn/discover-utils/components';
import { StepPreviewBanner } from '@kbn/esql-browser';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { StepPreviewState } from '../../data_fetching/fetch_step_preview';
import { StepPreviewGrid } from './step_preview_grid';
import { useIsStepPreviewOutOfDate, useStepPreviewActions } from './use_step_preview';

const bodyCss = css({ position: 'relative', minHeight: 0 });
const gridCss = css({ width: '100%', height: '100%', overflow: 'hidden' });

const StepPreviewBody = ({
  preview: { request, result, error, isLoading },
  titleId,
}: {
  preview: StepPreviewState;
  titleId: string;
}) => {
  const { steps, activeIndex } = request;

  if (error) {
    return (
      <ErrorCallout
        title={i18n.translate('discover.stepPreview.errorTitle', {
          defaultMessage: 'This step could not be previewed',
        })}
        error={error}
        isEsqlMode
      />
    );
  }
  if (!result) {
    return (
      <EuiFlexGroup alignItems="center" justifyContent="center" className="eui-fullHeight">
        <EuiFlexItem grow={false}>
          <EuiLoadingSpinner size="l" />
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }
  if (result.records.length === 0 && !isLoading) {
    return (
      <EuiEmptyPrompt
        titleSize="xs"
        title={
          <h3>
            <FormattedMessage
              id="discover.stepPreview.noRowsTitle"
              defaultMessage="No rows after this step"
            />
          </h3>
        }
        body={
          activeIndex === 0 ? (
            <FormattedMessage
              id="discover.stepPreview.noRowsInSource"
              defaultMessage="The source has no rows in this time range, so the steps after it have none to work with."
            />
          ) : (
            <FormattedMessage
              id="discover.stepPreview.noRowsAfterStep"
              defaultMessage="Go back a step to see the rows that this step received."
            />
          )
        }
        data-test-subj="discoverStepPreviewNoRows"
      />
    );
  }
  return (
    <div className="unifiedDataTable" css={gridCss}>
      <StepPreviewGrid
        // Each result starts with its own columns.
        key={result.dataSource?.id ?? steps[activeIndex].query}
        stepQuery={steps[activeIndex].query}
        result={result}
        isLoading={isLoading}
        ariaLabelledBy={titleId}
      />
    </div>
  );
};

/** Shows the rows after one step of the ES|QL query, in place of the results of the tab. */
export const StepPreview = ({ preview }: { preview: StepPreviewState }) => {
  const { request, context, isLoading, result, error } = preview;
  const { closePreview, continueInNewTab, goToStep } = useStepPreviewActions();
  const isOutOfDate = useIsStepPreviewOutOfDate(request, context);
  const titleId = useGeneratedHtmlId({ prefix: 'discoverStepPreview' });

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="none"
      responsive={false}
      className="eui-fullHeight"
      data-test-subj="discoverStepPreview"
    >
      <EuiScreenReaderOnly>
        <h2 id={titleId}>
          <FormattedMessage
            id="discover.stepPreview.ariaLabel"
            defaultMessage="Rows after the previewed step"
          />
        </h2>
      </EuiScreenReaderOnly>
      <EuiFlexItem grow={false}>
        <StepPreviewBanner
          request={request}
          isLoading={isLoading}
          rowCount={error ? undefined : result?.records.length}
          isOutOfDate={isOutOfDate}
          closeLabel={i18n.translate('discover.stepPreview.backToResultsLabel', {
            defaultMessage: 'Back to results',
          })}
          onStepChange={(index) => goToStep(request, index)}
          onClose={closePreview}
          onContinueInNewTab={() => continueInNewTab(request)}
        />
      </EuiFlexItem>
      <EuiFlexItem css={bodyCss}>
        <StepPreviewBody preview={preview} titleId={titleId} />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
