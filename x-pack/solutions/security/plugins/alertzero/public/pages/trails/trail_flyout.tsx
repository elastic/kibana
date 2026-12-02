/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiEmptyPrompt,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiLoadingSpinner,
  EuiTab,
  EuiTabs,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type { Trail, TrailResolution } from '@kbn/alertzero-common';
import { useTrailByAlert, useTrailByBatch } from '../../hooks/use_trails_api';
import { TrailGraph } from './graph/trail_graph';
import { TrailSummaryPanel } from './summary/trail_summary_panel';
import type { TrailView } from './trail_url_state';
import {
  FLYOUT_ERROR_BODY,
  FLYOUT_ERROR_TITLE,
  FLYOUT_LOADING,
  FLYOUT_RETRY,
  FLYOUT_TAB_GRAPH,
  FLYOUT_TAB_SUMMARY,
  FLYOUT_TABS_ARIA_LABEL,
  FLYOUT_TITLE,
  FLYOUT_UNAVAILABLE,
  FLYOUT_UNAVAILABLE_BATCH,
  FLYOUT_UNAVAILABLE_UNKNOWN,
  getFlyoutAlertReference,
  getFlyoutBatchReference,
  getFlyoutRuleTitle,
} from './translations';

interface TrailFlyoutProps {
  batchExecutionId?: string;
  alertId?: string;
  view: TrailView;
  onViewChange: (view: TrailView) => void;
  onClose: () => void;
}

const getRuleName = ({ nodes }: Trail): string | undefined => {
  const alertsNode = nodes.find(({ type }) => type === 'alerts');
  return alertsNode?.type === 'alerts' ? alertsNode.details.ruleName : undefined;
};

const hasCopyFor = (copy: object, reason: string): boolean =>
  Object.prototype.hasOwnProperty.call(copy, reason);

/** `isBatch` is true for a trail opened by its triage run: the copy then speaks of the run. */
const UnavailablePrompt: React.FC<{ reason: string; isBatch: boolean }> = ({ reason, isBatch }) => {
  const { title, body } =
    isBatch && hasCopyFor(FLYOUT_UNAVAILABLE_BATCH, reason)
      ? FLYOUT_UNAVAILABLE_BATCH[reason as keyof typeof FLYOUT_UNAVAILABLE_BATCH]
      : hasCopyFor(FLYOUT_UNAVAILABLE, reason)
        ? FLYOUT_UNAVAILABLE[reason as keyof typeof FLYOUT_UNAVAILABLE]
        : FLYOUT_UNAVAILABLE_UNKNOWN;

  return (
    <EuiEmptyPrompt
      data-test-subj="trailFlyoutUnavailable"
      data-reason={reason}
      iconType="timeline"
      title={<h2>{title}</h2>}
      body={<p>{body}</p>}
    />
  );
};

const FlyoutContent: React.FC<{
  resolution?: TrailResolution;
  isLoading: boolean;
  isBatch: boolean;
  view: TrailView;
  error: Error | null;
  onRetry: () => void;
  onShowSummary: () => void;
}> = ({ resolution, isLoading, isBatch, view, error, onRetry, onShowSummary }) => {
  if (error) {
    return (
      <KbnDangerCallout
        announceOnMount
        title={FLYOUT_ERROR_TITLE}
        text={<p>{FLYOUT_ERROR_BODY}</p>}
        actionProps={{
          primary: {
            children: FLYOUT_RETRY,
            onClick: onRetry,
            'data-test-subj': 'trailFlyoutRetry',
          },
        }}
        data-test-subj="trailFlyoutError"
      />
    );
  }

  if (isLoading || !resolution) {
    return (
      <EuiEmptyPrompt
        data-test-subj="trailFlyoutLoading"
        icon={<EuiLoadingSpinner size="xl" />}
        title={<h2>{FLYOUT_LOADING}</h2>}
      />
    );
  }

  if (resolution.kind !== 'trail') {
    return <UnavailablePrompt reason={resolution.reason} isBatch={isBatch} />;
  }

  return view === 'graph' ? (
    <TrailGraph trail={resolution.trail} onShowSummary={onShowSummary} />
  ) : (
    <TrailSummaryPanel trail={resolution.trail} />
  );
};

/**
 * The trail of one triage run, or of the run that triaged one alert. With a run and an alert the
 * run is loaded and the alert is highlighted along its path.
 */
export const TrailFlyout: React.FC<TrailFlyoutProps> = ({
  batchExecutionId,
  alertId,
  view,
  onViewChange,
  onClose,
}) => {
  const titleId = useGeneratedHtmlId();
  const summaryTabId = useGeneratedHtmlId({ prefix: 'trailFlyoutTab', suffix: 'summary' });
  const graphTabId = useGeneratedHtmlId({ prefix: 'trailFlyoutTab', suffix: 'graph' });
  const tabPanelId = useGeneratedHtmlId({ prefix: 'trailFlyoutTabPanel' });
  const byBatch = useTrailByBatch(batchExecutionId, alertId);
  const byAlert = useTrailByAlert(batchExecutionId ? undefined : alertId);
  const { data, isLoading, error, refetch } = batchExecutionId ? byBatch : byAlert;

  const ruleName = data?.kind === 'trail' ? getRuleName(data.trail) : undefined;
  const references = [
    batchExecutionId ? getFlyoutBatchReference(batchExecutionId) : undefined,
    alertId ? getFlyoutAlertReference(alertId) : undefined,
  ].filter((reference): reference is string => reference !== undefined);

  return (
    <EuiFlyout
      size="l"
      ownFocus={false}
      onClose={onClose}
      aria-labelledby={titleId}
      data-test-subj="trailFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={titleId} data-test-subj="trailFlyoutTitle">
            {ruleName ? getFlyoutRuleTitle(ruleName) : FLYOUT_TITLE}
          </h2>
        </EuiTitle>
        <EuiText size="xs" color="subdued" data-test-subj="trailFlyoutReference">
          {references.join(' · ')}
        </EuiText>
        <EuiTabs bottomBorder={false} aria-label={FLYOUT_TABS_ARIA_LABEL}>
          <EuiTab
            id={summaryTabId}
            aria-controls={tabPanelId}
            isSelected={view === 'summary'}
            onClick={() => onViewChange('summary')}
            data-test-subj="trailFlyoutTab-summary"
          >
            {FLYOUT_TAB_SUMMARY}
          </EuiTab>
          <EuiTab
            id={graphTabId}
            aria-controls={tabPanelId}
            isSelected={view === 'graph'}
            onClick={() => onViewChange('graph')}
            data-test-subj="trailFlyoutTab-graph"
          >
            {FLYOUT_TAB_GRAPH}
          </EuiTab>
        </EuiTabs>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <div
          role="tabpanel"
          id={tabPanelId}
          aria-labelledby={view === 'graph' ? graphTabId : summaryTabId}
          data-test-subj="trailFlyoutTabPanel"
        >
          <FlyoutContent
            resolution={data}
            isLoading={isLoading}
            isBatch={Boolean(batchExecutionId)}
            view={view}
            error={error}
            onRetry={() => {
              void refetch();
            }}
            onShowSummary={() => onViewChange('summary')}
          />
        </div>
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};
