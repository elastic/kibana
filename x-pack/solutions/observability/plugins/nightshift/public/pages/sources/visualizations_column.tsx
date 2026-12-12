/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiI18nNumber, EuiIconTip, EuiText } from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { SignificantEventsWorkflowStatusResult } from '@kbn/significant-events-schema';
import React from 'react';
import { useSourceVisualizations } from '../../data/knowledge_indicators/use_source_visualizations';

const VISUALIZATIONS_COUNT_POLL_INTERVAL_MS = 10_000;
const VISUALIZATIONS_COUNT_REFRESH_ERROR_TOOLTIP = i18n.translate(
  'xpack.nightshift.sources.visualizationsColumn.refreshErrorTooltip',
  { defaultMessage: 'Unable to refresh the visualization count. Retrying automatically.' }
);

interface VisualizationsColumnProps {
  sourceId: string;
  streamOnboardingResult?: SignificantEventsWorkflowStatusResult;
  /** The count belongs to the previous query until the new run is reported. */
  isAwaitingRun: boolean;
}

/** How many visualization KIs (stored charts) a source has, as the KI and query columns show theirs. */
export function VisualizationsColumn({
  sourceId,
  streamOnboardingResult,
  isAwaitingRun,
}: VisualizationsColumnProps) {
  const { total, hasError } = useSourceVisualizations(sourceId, [streamOnboardingResult], {
    refetchInterval: VISUALIZATIONS_COUNT_POLL_INTERVAL_MS,
  });

  return (
    <EuiText
      size="s"
      className={css`
        text-align: center;
        font-family: 'Roboto Mono', monospace;
      `}
    >
      {hasError ? (
        <EuiIconTip
          type="warning"
          color="danger"
          content={VISUALIZATIONS_COUNT_REFRESH_ERROR_TOOLTIP}
          aria-label={VISUALIZATIONS_COUNT_REFRESH_ERROR_TOOLTIP}
          disableScreenReaderOutput
        />
      ) : !isAwaitingRun && total ? (
        <EuiI18nNumber value={total} />
      ) : (
        '—'
      )}
    </EuiText>
  );
}
