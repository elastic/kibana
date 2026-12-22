/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo } from 'react';
import { EuiBasicTable, EuiText, useEuiOverflowScroll, useEuiTheme } from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { css } from '@emotion/react';
import { STEP_PREVIEW_ROWS, StepPreviewBanner } from '@kbn/esql-browser';
import type { ESQLRow } from '@kbn/es-types';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type { ESQLEditorTelemetryService } from '../telemetry/telemetry_service';
import type { PanelPreview } from './use_panel_preview';

// Every column is in the DOM, and an index can have thousands.
const MAX_COLUMNS = 50;

interface PreviewRow {
  id: number;
  values: ESQLRow;
}

const formatCell = (value: ESQLRow[number]): string => {
  if (value === null || value === undefined) {
    return '-';
  }
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
};

interface PreviewPanelProps {
  preview: PanelPreview;
  /** The query of the editor now, which can differ from the previewed one. */
  currentQuery: string;
  telemetryService: ESQLEditorTelemetryService;
  runPreview: (request: PanelPreview['request']) => void;
  onClose: () => void;
  onOpenQueryInNewTab?: (tabName: string, esqlQuery: string) => Promise<void>;
}

/** Shows the rows of a step inside the editor, for an application that does not show them itself. */
export const PreviewPanel = ({
  preview: { request, isLoading, result, error },
  currentQuery,
  telemetryService,
  runPreview,
  onClose,
  onOpenQueryInNewTab,
}: PreviewPanelProps) => {
  const { euiTheme } = useEuiTheme();
  const { steps, activeIndex, query } = request;
  const stepCount = steps.length;

  const columns = useMemo<Array<EuiBasicTableColumn<PreviewRow>>>(
    () =>
      (result?.columns ?? []).slice(0, MAX_COLUMNS).map(({ name }, index) => ({
        name,
        width: `calc(${euiTheme.size.base} * 10)`,
        truncateText: true,
        render: ({ values }: PreviewRow) => formatCell(values[index]),
      })),
    [euiTheme.size.base, result]
  );
  const items = useMemo<PreviewRow[]>(
    () => (result?.values ?? []).slice(0, STEP_PREVIEW_ROWS).map((values, id) => ({ id, values })),
    [result]
  );
  const hiddenColumnCount = (result?.columns.length ?? 0) - MAX_COLUMNS;

  const bodyStyle = css`
    max-block-size: calc(${euiTheme.size.base} * 16);
    ${useEuiOverflowScroll('y')}
    overflow-x: auto;
  `;

  return (
    <div data-test-subj="ESQLEditor-stepPreviewPanel">
      <StepPreviewBanner
        request={request}
        isLoading={isLoading}
        rowCount={result?.values.length}
        isOutOfDate={currentQuery.trim() !== query.trim()}
        closeLabel={i18n.translate('esqlEditor.stepPreview.closeLabel', {
          defaultMessage: 'Close preview',
        })}
        onStepChange={(index) => {
          telemetryService.trackStepPreview({ action: 'navigated', stepIndex: index, stepCount });
          runPreview({ ...request, activeIndex: index });
        }}
        onClose={onClose}
        onContinueInNewTab={
          onOpenQueryInNewTab
            ? () => {
                telemetryService.trackStepPreview({
                  action: 'continued_in_new_tab',
                  stepIndex: activeIndex,
                  stepCount,
                });
                onOpenQueryInNewTab(steps[activeIndex].name, steps[activeIndex].query);
              }
            : undefined
        }
      />
      {error ? (
        <KbnDangerCallout
          announceOnMount
          size="s"
          title={i18n.translate('esqlEditor.stepPreview.errorTitle', {
            defaultMessage: 'This step could not be previewed',
          })}
          text={error.message}
          data-test-subj="ESQLEditor-stepPreviewError"
        />
      ) : (
        result && (
          <div css={bodyStyle} tabIndex={0} role="region" aria-label={PANEL_LABEL}>
            <EuiBasicTable<PreviewRow>
              tableCaption={PANEL_LABEL}
              items={items}
              itemId="id"
              columns={columns}
              loading={isLoading}
              compressed
              responsiveBreakpoint={false}
              noItemsMessage={i18n.translate('esqlEditor.stepPreview.noRows', {
                defaultMessage: 'No rows are left after this step',
              })}
              data-test-subj="ESQLEditor-stepPreviewTable"
            />
            {hiddenColumnCount > 0 && (
              <EuiText size="xs" color="subdued">
                <FormattedMessage
                  id="esqlEditor.stepPreview.hiddenColumns"
                  defaultMessage="{count, plural, one {# more column is} other {# more columns are}} not shown"
                  values={{ count: hiddenColumnCount }}
                />
              </EuiText>
            )}
          </div>
        )
      )}
    </div>
  );
};

const PANEL_LABEL = i18n.translate('esqlEditor.stepPreview.panelLabel', {
  defaultMessage: 'Rows after the previewed step',
});
