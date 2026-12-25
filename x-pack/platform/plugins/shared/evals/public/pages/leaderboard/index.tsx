/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiEmptyPrompt,
  EuiLoadingChart,
  EuiPageSection,
  EuiSpacer,
  EuiTab,
  EuiTabs,
} from '@elastic/eui';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { useHistory, useLocation } from 'react-router-dom';
import { useModelLeaderboard } from '../../hooks/use_evals_api';
import { getErrorMessage } from '../../utils/get_error_message';
import { DEFAULT_FILTERS, LeaderboardFilterBar, type LeaderboardFilters } from './filter_bar';
import { LeaderboardDataDetails } from './data_details';
import { BY_SUITE } from './leaderboard_helpers';
import { LeaderboardMethodology } from './methodology';
import { ModelExamplesFlyout, type ExamplesTarget } from './model_examples_flyout';
import { LeaderboardScorecard } from './scorecard';
import { ScoreIntervals } from './score_intervals';
import { LeaderboardStats, LeaderboardVerdict } from './verdict';
import * as i18n from './translations';

const SUITES_PARAM = 'suites';
const VIEW_PARAM = 'view';
const METHODOLOGY_VIEW = 'methodology';

const useUrlState = () => {
  const history = useHistory();
  const { search, pathname } = useLocation();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const update = useCallback(
    (key: string, value: string | undefined) => {
      const next = new URLSearchParams(search);
      if (value) {
        next.set(key, value);
      } else {
        next.delete(key);
      }
      history.replace({ pathname, search: next.toString() });
    },
    [history, pathname, search]
  );
  const selectedSuites = useMemo(
    () => (params.get(SUITES_PARAM) ?? '').split(',').filter((suiteId) => suiteId.length > 0),
    [params]
  );
  const methodologyParams = new URLSearchParams(search);
  methodologyParams.set(VIEW_PARAM, METHODOLOGY_VIEW);
  return {
    selectedSuites,
    methodologyHref: history.createHref({ pathname, search: methodologyParams.toString() }),
    setSelectedSuites: (suites: string[]) => update(SUITES_PARAM, suites.join(',')),
    isMethodology: params.get(VIEW_PARAM) === METHODOLOGY_VIEW,
    setMethodology: (show: boolean) => update(VIEW_PARAM, show ? METHODOLOGY_VIEW : undefined),
  };
};

/** A single suite always shows its evaluators; several suites start with one column per suite. */
const resolveBreakdown = (suites: string[], choice: string): string => {
  if (suites.length === 1) {
    return suites[0];
  }
  return suites.includes(choice) ? choice : BY_SUITE;
};

export const LeaderboardPage: React.FC = () => {
  const { selectedSuites, methodologyHref, setSelectedSuites, isMethodology, setMethodology } =
    useUrlState();
  const [filters, setFilters] = useState<LeaderboardFilters>(DEFAULT_FILTERS);
  const [breakdownChoice, setBreakdownChoice] = useState<string>(BY_SUITE);
  const [examplesTarget, setExamplesTarget] = useState<ExamplesTarget | null>(null);

  const sharedFilters = {
    from: `now-${filters.days}d`,
    to: 'now',
    ...(filters.branch.length > 0 && { branch: filters.branch }),
    ...(filters.pipelines.length > 0 && { pipelines: filters.pipelines }),
    ...(filters.datasets.length > 0 && { dataset_ids: filters.datasets }),
    include_local_runs: filters.includeLocalRuns,
    ...(filters.latestRuns !== undefined && { latest_runs_per_example: filters.latestRuns }),
  };
  const { data, isFetching, error } = useModelLeaderboard({
    ...sharedFilters,
    suite_ids: selectedSuites,
    min_coverage: filters.minCoverage,
  });

  const models = useMemo(() => data?.models ?? [], [data?.models]);
  const evaluators = useMemo(() => data?.evaluators ?? [], [data?.evaluators]);
  const rankedCount = models.filter(({ status }) => status === 'ranked').length;
  const rankedSuites = useMemo(
    () =>
      selectedSuites.filter((suiteId) =>
        evaluators.some((evaluator) => evaluator.ranked && evaluator.suiteId === suiteId)
      ),
    [evaluators, selectedSuites]
  );
  const unrankedSuites = selectedSuites.filter((suiteId) => !rankedSuites.includes(suiteId));
  // Suites that cannot be ranked still have scores to browse, so every selected suite is offered.
  const breakdown = resolveBreakdown(selectedSuites, breakdownChoice);
  const stats = (
    <LeaderboardStats
      models={models}
      unrankedSuites={unrankedSuites}
      methodologyHref={methodologyHref}
      onShowMethodology={() => setMethodology(true)}
    />
  );

  const renderRankings = () => {
    if (error) {
      return (
        <KbnDangerCallout
          announceOnMount
          size="s"
          title={i18n.LOAD_ERROR_TITLE}
          text={<p>{getErrorMessage(error)}</p>}
        />
      );
    }
    if (selectedSuites.length === 0) {
      return (
        <EuiEmptyPrompt
          iconType="table"
          title={<h3>{i18n.NO_SUITES_TITLE}</h3>}
          body={<p>{i18n.NO_SUITES_BODY}</p>}
        />
      );
    }
    if (models.length === 0) {
      return isFetching ? (
        <EuiEmptyPrompt
          icon={<EuiLoadingChart size="xl" />}
          title={<h3>{i18n.LOADING_TITLE}</h3>}
          body={<p>{i18n.LOADING_BODY}</p>}
          data-test-subj="evalsLeaderboardLoading"
        />
      ) : (
        <EuiEmptyPrompt iconType="magnify" title={<h3>{i18n.NO_MODELS_TITLE}</h3>} />
      );
    }
    return (
      <>
        {data?.truncated && (
          <>
            <KbnWarningCallout
              announceOnMount
              size="s"
              title={i18n.TRUNCATED_TITLE}
              text={i18n.TRUNCATED_BODY}
            />
            <EuiSpacer size="m" />
          </>
        )}
        {!isFetching && rankedCount < 2 ? (
          <>
            <KbnWarningCallout
              size="s"
              title={i18n.TOO_FEW_RANKED_TITLE}
              text={i18n.TOO_FEW_RANKED_BODY}
            />
            <EuiSpacer size="s" />
            {stats}
          </>
        ) : (
          <LeaderboardVerdict suites={rankedSuites} models={models} stats={stats} />
        )}
        <EuiSpacer size="m" />
        <ScoreIntervals models={models} />
        <EuiSpacer size="m" />
        <LeaderboardScorecard
          models={models}
          evaluators={evaluators}
          slices={data?.slices ?? []}
          suites={selectedSuites}
          breakdown={breakdown}
          onBreakdownChange={setBreakdownChoice}
          isLoading={isFetching}
          onShowExamples={setExamplesTarget}
        />
        <EuiSpacer size="l" />
        <LeaderboardDataDetails slices={data?.slices ?? []} />
        {examplesTarget && (
          <ModelExamplesFlyout
            target={examplesTarget}
            suites={selectedSuites}
            evaluators={evaluators}
            datasets={data?.availableDatasets ?? []}
            filters={sharedFilters}
            onClose={() => setExamplesTarget(null)}
          />
        )}
      </>
    );
  };

  return (
    <EuiPageSection paddingSize="none" data-test-subj="evalsLeaderboardPage">
      <LeaderboardFilterBar
        availableSuites={data?.availableSuites ?? []}
        availablePipelines={data?.availablePipelines ?? []}
        availableDatasets={data?.availableDatasets ?? []}
        selectedSuites={selectedSuites}
        onSuitesChange={(suites) => {
          // Dataset ids belong to suites, so a selection would not carry over.
          setFilters((current) => ({ ...current, datasets: [] }));
          setSelectedSuites(suites);
        }}
        filters={filters}
        onFiltersChange={setFilters}
      />
      <EuiSpacer size="m" />
      <EuiTabs size="s" bottomBorder>
        <EuiTab isSelected={!isMethodology} onClick={() => setMethodology(false)}>
          {i18n.RANKINGS_TAB}
        </EuiTab>
        <EuiTab isSelected={isMethodology} onClick={() => setMethodology(true)}>
          {i18n.METHODOLOGY_TAB}
        </EuiTab>
      </EuiTabs>
      <EuiSpacer size="m" />
      {isMethodology ? <LeaderboardMethodology /> : renderRankings()}
    </EuiPageSection>
  );
};
