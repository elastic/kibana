/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import { css } from '@emotion/react';
import { EuiEmptyPrompt, EuiFlexGroup, EuiFlexItem, EuiText } from '@elastic/eui';
import { useHistory, useLocation } from 'react-router-dom';
import type { CoreStart } from '@kbn/core/public';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { PROPOSALS_UI_CAPABILITY_SHOW } from '@kbn/proposals-common';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { MAX_TRAIL_VERDICT_SCAN, TRAIL_RUN_GROUPS } from '@kbn/alertzero-common';
import type { TrailRange, TrailRunGroup } from '@kbn/alertzero-common';
import { AlertZeroPageHeader } from '../../components/alertzero_page_header';
import { useAppHeadingTitle } from '../../components/app_chrome';
import { AlertZeroPageSection } from '../../components/layout/alertzero_page_section';
import { ALERTZERO_PAGE_CONTENT_WIDTH } from '../../components/layout/constants';
import { useAlertZeroDocTitle } from '../../hooks/use_alertzero_doc_title';
import { TrailFlyout } from './trail_flyout';
import { TrailRangePanel } from './trail_range_panel';
import { TrailRunsPanel } from './trail_runs_panel';
import {
  buildTrailUrlSearch,
  getEffectivePin,
  getPinUrlState,
  parseTrailUrlState,
} from './trail_url_state';
import type { TrailUrlState, TrailView } from './trail_url_state';
import {
  getRunsTruncatedNote,
  LIST_CAPTION,
  MISSING_PROPOSALS_PRIVILEGES_DESCRIPTION,
  MISSING_PROPOSALS_PRIVILEGES_TITLE,
  PAGE_SUBTITLE,
  PAGE_TITLE,
} from './translations';
import { useTrailRunTotals } from './use_trail_run_totals';

/** The URL param of each panel's page. */
const PAGE_PARAMS = {
  true_positive: 'tpPage',
  false_positive: 'fpPage',
  other: 'otherPage',
} as const satisfies Record<TrailRunGroup, keyof TrailUrlState>;

export interface TrailsFlyoutProps {
  batchExecutionId?: string;
  alertId?: string;
  /** The proposal the trail was opened from: its `alert` is only the lookup key and pins nothing. */
  openedFromProposalId?: string;
  view: TrailView;
  onViewChange: (view: TrailView) => void;
  /** The alert the open trail is pinned to: `pin` of the URL, else `alert` (never from a proposal). */
  pinnedAlertId?: string;
  /** Pins an alert or unpins with `undefined`; `batchExecutionId` is the run the trail resolved to. */
  onPinChange: (alertId: string | undefined, batchExecutionId: string) => void;
  onlyPath: boolean;
  onOnlyPathChange: (onlyPath: boolean) => void;
  onClose: () => void;
}

interface TrailsPageProps {
  /** Replaces the trail flyout the page renders while the URL names a trail or an alert (tests). */
  renderFlyout?: (props: TrailsFlyoutProps) => React.ReactNode;
}

/**
 * Gates the page like the queue page: the summary, batch and alert routes need the proposals read
 * privilege, so without it nothing below mounts and no request goes out.
 */
export const TrailsPage: React.FC<TrailsPageProps> = ({ renderFlyout }) => {
  const {
    services: { application },
  } = useKibana<CoreStart>();

  if (application.capabilities.proposals?.[PROPOSALS_UI_CAPABILITY_SHOW] !== true) {
    return (
      <EuiEmptyPrompt
        data-test-subj="trailsProposalsPrivilegesGate"
        iconType="lock"
        title={<h2>{MISSING_PROPOSALS_PRIVILEGES_TITLE}</h2>}
        body={<p>{MISSING_PROPOSALS_PRIVILEGES_DESCRIPTION}</p>}
      />
    );
  }

  return <TrailsPageContent renderFlyout={renderFlyout} />;
};

/**
 * Lists the alert triage runs of a time range in a panel per verdict group. The range, the page of
 * each panel and the open trail live in the URL, so a link opens the same view and Back steps
 * through it.
 */
const TrailsPageContent: React.FC<TrailsPageProps> = ({ renderFlyout }) => {
  useAlertZeroDocTitle(PAGE_TITLE);
  useAppHeadingTitle(PAGE_TITLE);

  const history = useHistory();
  const { pathname, search } = useLocation();
  const { range, trail, alert, proposal, pin, onlyPath, tpPage, fpPage, otherPage, view } = useMemo(
    () => parseTrailUrlState(search),
    [search]
  );
  const pinnedAlertId = getEffectivePin({ pin, alert, proposal });

  const navigate = useCallback(
    (next: Partial<TrailUrlState>, { replace = false }: { replace?: boolean } = {}) => {
      const nextSearch = buildTrailUrlSearch({
        range,
        trail,
        alert,
        proposal,
        pin,
        onlyPath,
        tpPage,
        fpPage,
        otherPage,
        view,
        ...next,
      });
      const location = { pathname, search: nextSearch ? `?${nextSearch}` : '' };
      if (replace) {
        history.replace(location);
      } else {
        history.push(location);
      }
    },
    [
      alert,
      fpPage,
      history,
      onlyPath,
      otherPage,
      pathname,
      pin,
      proposal,
      range,
      tpPage,
      trail,
      view,
    ]
  );

  const getTrailHref = useCallback(
    (batchExecutionId: string) =>
      history.createHref({
        pathname,
        search: `?${buildTrailUrlSearch({ range, tpPage, fpPage, otherPage, trail: batchExecutionId })}`,
      }),
    [fpPage, history, otherPage, pathname, range, tpPage]
  );

  const onRangeChange = useCallback(
    (nextRange: TrailRange) => navigate({ range: nextRange, tpPage: 1, fpPage: 1, otherPage: 1 }),
    [navigate]
  );
  const getPageChangeHandler = useCallback(
    (group: TrailRunGroup) => (nextPage: number, options?: { replace?: boolean }) =>
      navigate({ [PAGE_PARAMS[group]]: nextPage }, options),
    [navigate]
  );
  const onSelect = useCallback(
    (batchExecutionId: string) =>
      navigate({
        trail: batchExecutionId,
        alert: undefined,
        proposal: undefined,
        pin: undefined,
        onlyPath: false,
      }),
    [navigate]
  );
  const onViewChange = useCallback(
    (nextView: TrailView) => navigate({ view: nextView }),
    [navigate]
  );
  // Pinning navigates like the view tab: Back and Forward step through the pins, a reload keeps the view.
  const onPinChange = useCallback(
    (alertId: string | undefined, batchExecutionId: string) =>
      navigate(
        getPinUrlState({ trail, alert, proposal, pin, onlyPath }, batchExecutionId, alertId)
      ),
    [alert, navigate, onlyPath, pin, proposal, trail]
  );
  const onOnlyPathChange = useCallback(
    (nextOnlyPath: boolean) => navigate({ onlyPath: nextOnlyPath }),
    [navigate]
  );
  const onClose = useCallback(
    () =>
      navigate({
        trail: undefined,
        alert: undefined,
        proposal: undefined,
        pin: undefined,
        onlyPath: false,
      }),
    [navigate]
  );

  const { truncated } = useTrailRunTotals(range);
  const pages: Record<TrailRunGroup, number> = {
    true_positive: tpPage,
    false_positive: fpPage,
    other: otherPage,
  };

  return (
    <AlertZeroPageSection
      contentProps={{
        css: css`
          width: ${ALERTZERO_PAGE_CONTENT_WIDTH}px;
          max-width: 100%;
          margin-inline: auto;
        `,
      }}
    >
      <EuiFlexGroup gutterSize="l" direction="column">
        <EuiFlexItem grow={false}>
          {/* The header's greeting is for the queue; this page has only its title. */}
          <AlertZeroPageHeader greeting="" title={PAGE_TITLE} subtitle={PAGE_SUBTITLE} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <TrailRangePanel range={range} onRangeChange={onRangeChange} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="s" color="subdued" data-test-subj="trailsListCaption">
            <p>{LIST_CAPTION}</p>
          </EuiText>
        </EuiFlexItem>
        {truncated ? (
          <EuiFlexItem grow={false}>
            <KbnInfoCallout
              size="s"
              title={getRunsTruncatedNote(MAX_TRAIL_VERDICT_SCAN)}
              data-test-subj="trailRunsTruncatedNote"
            />
          </EuiFlexItem>
        ) : null}
        {TRAIL_RUN_GROUPS.map((group) => (
          <EuiFlexItem grow={false} key={group}>
            <TrailRunsPanel
              group={group}
              range={range}
              page={pages[group]}
              onPageChange={getPageChangeHandler(group)}
              onOpenTrail={onSelect}
              getTrailHref={getTrailHref}
            />
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
      {trail || alert
        ? (renderFlyout?.({
            batchExecutionId: trail,
            alertId: alert,
            openedFromProposalId: proposal,
            view,
            onViewChange,
            pinnedAlertId,
            onPinChange,
            onlyPath,
            onOnlyPathChange,
            onClose,
          }) ?? (
            <TrailFlyout
              batchExecutionId={trail}
              alertId={alert}
              openedFromProposalId={proposal}
              view={view}
              onViewChange={onViewChange}
              pinnedAlertId={pinnedAlertId}
              onPinChange={onPinChange}
              onlyPath={onlyPath}
              onOnlyPathChange={onOnlyPathChange}
              onClose={onClose}
            />
          ))
        : null}
    </AlertZeroPageSection>
  );
};
