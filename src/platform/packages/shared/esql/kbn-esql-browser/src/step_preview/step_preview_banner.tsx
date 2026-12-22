/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect, useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiPanel,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { getStepColumnChanges, type StepColumnChanges } from './column_changes';
import { canPreviewStep, STEP_PREVIEW_ROWS } from './step_preview_query';
import type { StepPreviewRequest } from './types';

const MAX_NAMED_COLUMNS = 10;

const PREVIOUS_STEP_LABEL = i18n.translate('esqlBrowser.stepPreview.previousStepLabel', {
  defaultMessage: 'Preview the previous step',
});

const NEXT_STEP_LABEL = i18n.translate('esqlBrowser.stepPreview.nextStepLabel', {
  defaultMessage: 'Preview the next step',
});

const nameColumns = (names: string[]): string => {
  const named = names.slice(0, MAX_NAMED_COLUMNS).join(', ');
  const hiddenCount = names.length - MAX_NAMED_COLUMNS;
  return hiddenCount > 0
    ? i18n.translate('esqlBrowser.stepPreview.moreColumns', {
        defaultMessage: '{named} and {hiddenCount} more',
        values: { named, hiddenCount },
      })
    : named;
};

const ColumnChanges = ({ added, removed }: StepColumnChanges) => {
  if (added.length === 0 && removed.length === 0) {
    return null;
  }
  return (
    <EuiToolTip
      content={
        <>
          {added.length > 0 && (
            <p>
              <FormattedMessage
                id="esqlBrowser.stepPreview.addedColumns"
                defaultMessage="Added: {names}"
                values={{ names: nameColumns(added) }}
              />
            </p>
          )}
          {removed.length > 0 && (
            <p>
              <FormattedMessage
                id="esqlBrowser.stepPreview.removedColumns"
                defaultMessage="Removed: {names}"
                values={{ names: nameColumns(removed) }}
              />
            </p>
          )}
        </>
      }
    >
      <EuiBadge color="hollow" tabIndex={0} data-test-subj="esqlStepPreviewColumnChanges">
        <FormattedMessage
          id="esqlBrowser.stepPreview.columnChanges"
          defaultMessage="columns +{added} −{removed}"
          values={{ added: added.length, removed: removed.length }}
        />
      </EuiBadge>
    </EuiToolTip>
  );
};

/** The column changes of a step, kept with the step they belong to so a late answer is not shown. */
const useColumnChanges = ({ steps, activeIndex }: StepPreviewRequest) => {
  const [result, setResult] = useState<{
    steps: StepPreviewRequest['steps'];
    index: number;
    changes: StepColumnChanges;
  }>();

  useEffect(() => {
    let isCurrent = true;
    getStepColumnChanges(steps, activeIndex)
      .catch(() => undefined)
      .then((changes) => {
        if (isCurrent && changes) {
          setResult({ steps, index: activeIndex, changes });
        }
      });
    return () => {
      isCurrent = false;
    };
  }, [steps, activeIndex]);

  return result?.steps === steps && result.index === activeIndex ? result.changes : undefined;
};

const RowCount = ({ rowCount }: { rowCount: number }) => (
  <EuiText size="s" color="subdued" data-test-subj="esqlStepPreviewRowCount">
    {rowCount > STEP_PREVIEW_ROWS ? (
      <FormattedMessage
        id="esqlBrowser.stepPreview.manyRows"
        defaultMessage="{count}+ rows"
        values={{ count: STEP_PREVIEW_ROWS }}
      />
    ) : (
      <FormattedMessage
        id="esqlBrowser.stepPreview.rowCount"
        defaultMessage="{count, plural, one {# row} other {# rows}}"
        values={{ count: rowCount }}
      />
    )}
  </EuiText>
);

export interface StepPreviewBannerProps {
  request: StepPreviewRequest;
  isLoading: boolean;
  /** How many rows came back, including the extra one that tells there are more. */
  rowCount?: number;
  /** True when what the preview ran on is no longer what the application would run now. */
  isOutOfDate?: boolean;
  /** The label of the button that closes the preview. */
  closeLabel: string;
  onStepChange: (index: number) => void;
  onClose: () => void;
  /** Opens the query up to the step in a new tab. The button is hidden without it. */
  onContinueInNewTab?: () => void;
}

/** Says which step of an ES|QL query is previewed, with the controls to move between the steps. */
export const StepPreviewBanner = ({
  request,
  isLoading,
  rowCount,
  isOutOfDate = false,
  closeLabel,
  onStepChange,
  onClose,
  onContinueInNewTab,
}: StepPreviewBannerProps) => {
  const { steps, activeIndex } = request;
  const columnChanges = useColumnChanges(request);

  return (
    <EuiPanel
      color="primary"
      paddingSize="s"
      borderRadius="none"
      hasShadow={false}
      grow={false}
      data-test-subj="esqlStepPreviewBanner"
    >
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiToolTip content={PREVIOUS_STEP_LABEL} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="chevronSingleLeft"
              aria-label={PREVIOUS_STEP_LABEL}
              isDisabled={!canPreviewStep(steps, activeIndex - 1)}
              onClick={() => onStepChange(activeIndex - 1)}
              data-test-subj="esqlStepPreviewPrevious"
            />
          </EuiToolTip>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="s" role="status" data-test-subj="esqlStepPreviewPosition">
            <FormattedMessage
              id="esqlBrowser.stepPreview.position"
              defaultMessage="Step {position} of {count}: {command}"
              values={{
                position: activeIndex + 1,
                count: steps.length,
                command: <strong>{steps[activeIndex]?.name}</strong>,
              }}
            />
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiToolTip content={NEXT_STEP_LABEL} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="chevronSingleRight"
              aria-label={NEXT_STEP_LABEL}
              isDisabled={!canPreviewStep(steps, activeIndex + 1)}
              onClick={() => onStepChange(activeIndex + 1)}
              data-test-subj="esqlStepPreviewNext"
            />
          </EuiToolTip>
        </EuiFlexItem>
        {isLoading ? (
          <EuiFlexItem grow={false}>
            <EuiLoadingSpinner size="m" data-test-subj="esqlStepPreviewLoading" />
          </EuiFlexItem>
        ) : (
          rowCount !== undefined && (
            <EuiFlexItem grow={false}>
              <RowCount rowCount={rowCount} />
            </EuiFlexItem>
          )
        )}
        {columnChanges && (
          <EuiFlexItem grow={false}>
            <ColumnChanges {...columnChanges} />
          </EuiFlexItem>
        )}
        {isOutOfDate && (
          <EuiFlexItem grow={false}>
            <EuiToolTip
              content={i18n.translate('esqlBrowser.stepPreview.outOfDateTooltip', {
                defaultMessage:
                  'The query, or what it runs on, changed after this preview. Preview the step again to update it.',
              })}
            >
              <EuiBadge color="warning" tabIndex={0} data-test-subj="esqlStepPreviewOutOfDate">
                <FormattedMessage
                  id="esqlBrowser.stepPreview.outOfDate"
                  defaultMessage="Out of date"
                />
              </EuiBadge>
            </EuiToolTip>
          </EuiFlexItem>
        )}
        <EuiFlexItem />
        {onContinueInNewTab && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="s"
              iconType="plus"
              onClick={onContinueInNewTab}
              data-test-subj="esqlStepPreviewContinueInNewTab"
            >
              <FormattedMessage
                id="esqlBrowser.stepPreview.continueInNewTab"
                defaultMessage="Continue in new tab"
              />
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="s"
            iconType="cross"
            onClick={onClose}
            data-test-subj="esqlStepPreviewClose"
          >
            {closeLabel}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
