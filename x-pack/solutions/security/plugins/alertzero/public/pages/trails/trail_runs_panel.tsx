/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiAccordion,
  EuiBadge,
  EuiButtonEmpty,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLoadingSpinner,
  EuiPanel,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import type { TrailRange, TrailRunGroup } from '@kbn/alertzero-common';
import { useTrails } from '../../hooks/use_trails_api';
import { DEFAULT_PAGE_SIZE, TrailRunsGrid } from './trail_runs_grid';
import {
  getRunsCountLabel,
  LIST_ERROR_BODY,
  LIST_ERROR_TITLE,
  LIST_LOADING,
  RUNS_COUNT_LOADING,
  RUNS_EMPTY,
  RUNS_PANEL_TITLES,
  RUNS_RETRY,
} from './translations';
import { useTrailRunTotals } from './use_trail_run_totals';

interface TrailRunsPanelProps {
  group: TrailRunGroup;
  range: TrailRange;
  /** One-based. */
  page: number;
  /** `replace` swaps the current history entry instead of adding one (a stale page moved to the last). */
  onPageChange: (page: number, options?: { replace?: boolean }) => void;
  onOpenTrail: (batchExecutionId: string) => void;
  /** Where the trail's flyout opens: the run link can be copied or opened in a new tab. */
  getTrailHref: (batchExecutionId: string) => string;
  /** Defaults to open, except for the Other panel. */
  isInitiallyOpen?: boolean;
}

/**
 * The triage runs of one verdict group as a titled, collapsible data grid with its own query, page
 * and states. The True positive and False positive panels always load; the Other panel loads when
 * it is expanded.
 */
export const TrailRunsPanel: React.FC<TrailRunsPanelProps> = ({
  group,
  range,
  page,
  onPageChange,
  onOpenTrail,
  getTrailHref,
  isInitiallyOpen = group !== 'other',
}) => {
  const { euiTheme } = useEuiTheme();
  const [isOpen, setIsOpen] = useState(isInitiallyOpen);
  const [perPage, setPerPage] = useState(DEFAULT_PAGE_SIZE);
  const { data, error, isPreviousData, refetch } = useTrails({
    range,
    verdict: group,
    page,
    perPage,
    enabled: group !== 'other' || isOpen,
  });
  const { verdictTotals } = useTrailRunTotals(range);

  // A stale URL can name a page past the last one: the server then answers with no rows and the
  // right total, so the panel moves to the last page instead of showing an empty page.
  const lastPage = data ? Math.max(1, Math.ceil(data.total / perPage)) : 1;
  const isBeyondLastPage =
    !isPreviousData &&
    data !== undefined &&
    data.total > 0 &&
    data.items.length === 0 &&
    page > lastPage;
  useEffect(() => {
    if (isBeyondLastPage) onPageChange(lastPage, { replace: true });
  }, [isBeyondLastPage, lastPage, onPageChange]);

  const onPerPageChange = useCallback(
    (nextPerPage: number) => {
      setPerPage(nextPerPage);
      if (page !== 1) onPageChange(1);
    },
    [onPageChange, page]
  );

  const count = verdictTotals?.[group];
  const hasFailed = Boolean(error) && !data;

  const renderCount = () => {
    if (count !== undefined) {
      return (
        <EuiBadge color="hollow" data-test-subj={`trailRunsCount-${group}`}>
          {getRunsCountLabel(count)}
        </EuiBadge>
      );
    }
    // A failed list leaves no totals to wait for.
    if (hasFailed) return null;
    return <EuiLoadingSpinner size="s" aria-label={RUNS_COUNT_LOADING} />;
  };

  const renderBody = () => {
    if (hasFailed) {
      return (
        <EuiEmptyPrompt
          data-test-subj={`trailRunsError-${group}`}
          color="danger"
          paddingSize="m"
          icon={<EuiIcon type="error" size="l" color="danger" aria-hidden={true} />}
          title={<h4>{LIST_ERROR_TITLE}</h4>}
          titleSize="xs"
          body={
            <EuiText size="xs" color="subdued">
              {LIST_ERROR_BODY}
            </EuiText>
          }
          actions={
            <EuiButtonEmpty
              size="s"
              iconType="refresh"
              onClick={() => refetch()}
              data-test-subj={`trailRunsRetry-${group}`}
            >
              {RUNS_RETRY}
            </EuiButtonEmpty>
          }
        />
      );
    }
    // Nothing is asked of a collapsed Other panel, so it has nothing to say yet.
    if (!data && group === 'other' && !isOpen) return null;
    if (!data || isBeyondLastPage) {
      return (
        <EuiPanel hasBorder={false} hasShadow={false} data-test-subj={`trailRunsLoading-${group}`}>
          <EuiText size="xs" color="subdued">
            {LIST_LOADING}
          </EuiText>
        </EuiPanel>
      );
    }
    if (data.total === 0) {
      return (
        <EuiPanel hasBorder={false} hasShadow={false} data-test-subj={`trailRunsEmpty-${group}`}>
          <EuiText size="xs" color="subdued">
            {RUNS_EMPTY[group]}
          </EuiText>
        </EuiPanel>
      );
    }
    // Inset, so the grid's own background does not paint over the panel's border.
    return (
      <div
        css={css`
          padding: 0 ${euiTheme.size.s} ${euiTheme.size.s};
        `}
      >
        <TrailRunsGrid
          group={group}
          items={data.items}
          total={data.total}
          page={page}
          perPage={perPage}
          isLoading={isPreviousData}
          getTrailHref={getTrailHref}
          onOpenTrail={onOpenTrail}
          onPageChange={onPageChange}
          onPerPageChange={onPerPageChange}
        />
      </div>
    );
  };

  return (
    <EuiPanel paddingSize="none" hasBorder data-test-subj={`trailRunsPanel-${group}`}>
      <EuiAccordion
        id={`trailRunsPanel-${group}-accordion`}
        forceState={isOpen ? 'open' : 'closed'}
        onToggle={setIsOpen}
        paddingSize="none"
        // Moves the arrow and title in from the panel's border (asked for explicitly: this targets an EUI class name).
        css={css`
          .euiAccordion__triggerWrapper {
            margin: 0 ${euiTheme.size.s};
          }
        `}
        buttonContent={
          <EuiFlexGroup
            alignItems="center"
            gutterSize="s"
            responsive={false}
            css={css`
              padding: ${euiTheme.size.base} 0;
            `}
          >
            <EuiFlexItem grow={false}>
              <EuiTitle
                size="xxs"
                css={css`
                  font-weight: ${euiTheme.font.weight.semiBold};
                `}
              >
                <h3>{RUNS_PANEL_TITLES[group]}</h3>
              </EuiTitle>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>{renderCount()}</EuiFlexItem>
          </EuiFlexGroup>
        }
      >
        {renderBody()}
      </EuiAccordion>
    </EuiPanel>
  );
};
