/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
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
import { TrailPinContext } from './graph/trail_pin_context';
import type { TrailPinContextValue } from './graph/trail_pin_context';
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

/** The test subject of the flyout element: how code outside it (the opener's Escape handling) finds it. */
export const TRAIL_FLYOUT_TEST_SUBJ = 'trailFlyout';

interface TrailFlyoutProps {
  batchExecutionId?: string;
  alertId?: string;
  /**
   * The proposal the trail was opened from. `alertId` is then only the key the trail is found by:
   * it pins nothing, and the graph and the Summary lead with the proposal's group.
   */
  openedFromProposalId?: string;
  view: TrailView;
  onViewChange: (view: TrailView) => void;
  /** The alert the trail is pinned to (`pin` of the URL, else `alert`, never from a proposal). */
  pinnedAlertId?: string;
  /**
   * Pins an alert, or unpins with `undefined`. `batchExecutionId` is the run the trail resolved to,
   * so a trail opened by an alert can keep showing the same run once it leaves `alert=`.
   */
  onPinChange: (alertId: string | undefined, batchExecutionId: string) => void;
  /** Draws only the path of the pinned alert. */
  onlyPath: boolean;
  onOnlyPathChange: (onlyPath: boolean) => void;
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
  pinnedAlertId?: string;
  openedFromProposalId?: string;
  onPinChange: (alertId: string | undefined) => void;
  onlyPath: boolean;
  onOnlyPathChange: (onlyPath: boolean) => void;
}> = ({
  resolution,
  isLoading,
  isBatch,
  view,
  error,
  onRetry,
  onShowSummary,
  pinnedAlertId,
  openedFromProposalId,
  onPinChange,
  onlyPath,
  onOnlyPathChange,
}) => {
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
    <TrailGraph
      trail={resolution.trail}
      onShowSummary={onShowSummary}
      pinnedAlertId={pinnedAlertId}
      openedFromProposalId={openedFromProposalId}
      onPinChange={onPinChange}
      onlyPath={onlyPath}
      onOnlyPathChange={onOnlyPathChange}
    />
  ) : (
    <TrailSummaryPanel
      trail={resolution.trail}
      pinnedAlertId={pinnedAlertId}
      openedFromProposalId={openedFromProposalId}
    />
  );
};

/**
 * The trail of one triage run, or of the run that triaged one alert. With a run and an alert the
 * run is loaded and the alert is highlighted along its path.
 */
export const TrailFlyout: React.FC<TrailFlyoutProps> = ({
  batchExecutionId,
  alertId,
  openedFromProposalId,
  view,
  onViewChange,
  pinnedAlertId,
  onPinChange,
  onlyPath,
  onOnlyPathChange,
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
  const resolvedBatchId = data?.kind === 'trail' ? data.trail.batchExecutionId : undefined;
  // Every alert row of both tabs pins through this; the run is the one the trail resolved to.
  const pinContext = useMemo<TrailPinContextValue | undefined>(
    () =>
      resolvedBatchId === undefined
        ? undefined
        : {
            pinnedAlertId,
            pin: (pinnedId) => onPinChange(pinnedId, resolvedBatchId),
            unpin: () => onPinChange(undefined, resolvedBatchId),
          },
    [onPinChange, pinnedAlertId, resolvedBatchId]
  );
  // Stable while their inputs are: they reach the graph's pin context, so a new function on every
  // render (every poll) would render every alert row again.
  const handleRetry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const handleShowSummary = useCallback(() => onViewChange('summary'), [onViewChange]);
  const handlePinChange = useCallback(
    (nextPinnedId: string | undefined) => {
      if (resolvedBatchId !== undefined) onPinChange(nextPinnedId, resolvedBatchId);
    },
    [onPinChange, resolvedBatchId]
  );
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
      data-test-subj={TRAIL_FLYOUT_TEST_SUBJ}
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
          <TrailPinContext.Provider value={pinContext}>
            <FlyoutContent
              resolution={data}
              isLoading={isLoading}
              isBatch={Boolean(batchExecutionId)}
              view={view}
              error={error}
              onRetry={handleRetry}
              onShowSummary={handleShowSummary}
              pinnedAlertId={pinnedAlertId}
              openedFromProposalId={openedFromProposalId}
              onPinChange={handlePinChange}
              onlyPath={onlyPath}
              onOnlyPathChange={onOnlyPathChange}
            />
          </TrailPinContext.Provider>
        </div>
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};
