/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import {
  EuiComboBox,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiIconTip,
  EuiSelect,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import type { LeaderboardDataset } from '@kbn/evals-common';
import { formatPercent } from './leaderboard_helpers';
import * as i18n from './translations';

export interface LeaderboardFilters {
  days: number;
  branch: string;
  /** Selected CI pipeline slugs; every CI pipeline when empty. */
  pipelines: string[];
  /** Selected dataset ids, in the order they were picked; every dataset when empty. */
  datasets: string[];
  includeLocalRuns: boolean;
  latestRuns?: number;
  minCoverage: number;
}

export const DEFAULT_FILTERS: LeaderboardFilters = {
  days: 30,
  branch: 'main',
  pipelines: [],
  datasets: [],
  includeLocalRuns: false,
  latestRuns: undefined,
  minCoverage: 0.8,
};

const DAY_OPTIONS = [7, 14, 30, 60, 90] as const;
const LATEST_RUN_OPTIONS = [1, 3, 5] as const;
const COVERAGE_OPTIONS = [0.5, 0.7, 0.8, 0.9, 1] as const;
const ALL_RUNS = 'all';
const LOCAL_RUNS = 'local';
const PIPELINE_PREFIX = 'kibana-evals-';
const PIPELINE_SUFFIX = '-llm-evals';

/** "kibana-evals-daily-llm-evals" -> "daily"; other slugs are shown as they are. */
const formatPipeline = (slug: string): string =>
  slug.startsWith(PIPELINE_PREFIX) && slug.endsWith(PIPELINE_SUFFIX)
    ? slug.slice(PIPELINE_PREFIX.length, -PIPELINE_SUFFIX.length)
    : slug;

const Label: React.FC<{ label: string; tip: string }> = ({ label, tip }) => (
  <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
    <EuiFlexItem grow={false}>{label}</EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiIconTip type="info" color="subdued" size="s" content={tip} />
    </EuiFlexItem>
  </EuiFlexGroup>
);

const BranchField: React.FC<{ branch: string; onChange: (branch: string) => void }> = ({
  branch,
  onChange,
}) => {
  const [draft, setDraft] = useState(branch);
  useEffect(() => setDraft(branch), [branch]);
  const commit = () => onChange(draft.trim());
  return (
    <EuiFieldText
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          commit();
        }
      }}
      css={{ width: 140 }}
    />
  );
};

const buildDatasetOptions = (
  datasets: LeaderboardDataset[],
  selectedSuites: string[]
): Array<EuiComboBoxOptionOption<string>> => {
  const toOption = ({ datasetId, datasetName }: LeaderboardDataset) => ({
    label: datasetName,
    value: datasetId,
  });
  if (selectedSuites.length <= 1) {
    return datasets.map(toOption);
  }
  return selectedSuites.map((suiteId) => ({
    label: suiteId,
    isGroupLabelOption: true,
    options: datasets.filter((dataset) => dataset.suiteId === suiteId).map(toOption),
  }));
};

export const LeaderboardFilterBar: React.FC<{
  availableSuites: string[];
  availablePipelines: string[];
  availableDatasets: LeaderboardDataset[];
  selectedSuites: string[];
  onSuitesChange: (suites: string[]) => void;
  filters: LeaderboardFilters;
  onFiltersChange: (filters: LeaderboardFilters) => void;
}> = ({
  availableSuites,
  availablePipelines,
  availableDatasets,
  selectedSuites,
  onSuitesChange,
  filters,
  onFiltersChange,
}) => {
  const set = (changes: Partial<LeaderboardFilters>) => onFiltersChange({ ...filters, ...changes });

  const suiteOptions = [...new Set([...availableSuites, ...selectedSuites])]
    .sort()
    .map((suiteId): EuiComboBoxOptionOption<string> => ({ label: suiteId, value: suiteId }));

  const pipelineOption = (slug: string): EuiComboBoxOptionOption<string> => ({
    label: formatPipeline(slug),
    value: slug,
  });
  const localOption: EuiComboBoxOptionOption<string> = {
    label: i18n.LOCAL_RUNS_OPTION,
    value: LOCAL_RUNS,
  };
  const pipelineOptions = [
    ...[...new Set([...availablePipelines, ...filters.pipelines])].sort().map(pipelineOption),
    localOption,
  ];
  const selectedPipelines = [
    ...filters.pipelines.map(pipelineOption),
    ...(filters.includeLocalRuns ? [localOption] : []),
  ];

  return (
    <EuiFlexGroup gutterSize="m" alignItems="flexEnd" responsive={false} wrap>
      <EuiFlexItem grow={false} css={{ width: 340 }}>
        <EuiFormRow label={i18n.SUITES_LABEL} fullWidth>
          <EuiComboBox
            fullWidth
            placeholder={i18n.SUITES_PLACEHOLDER}
            options={suiteOptions}
            selectedOptions={selectedSuites.map((suiteId) => ({ label: suiteId, value: suiteId }))}
            onChange={(selected) => onSuitesChange(selected.map(({ label }) => label))}
            data-test-subj="evalsLeaderboardSuites"
          />
        </EuiFormRow>
      </EuiFlexItem>
      <EuiFlexItem grow={false} css={{ width: 300 }}>
        <EuiFormRow
          label={<Label label={i18n.DATASETS_LABEL} tip={i18n.DATASETS_HELP} />}
          fullWidth
        >
          <EuiComboBox
            fullWidth
            placeholder={i18n.DATASETS_PLACEHOLDER}
            isDisabled={selectedSuites.length === 0}
            options={buildDatasetOptions(availableDatasets, selectedSuites)}
            selectedOptions={filters.datasets.map((datasetId) => ({
              label:
                availableDatasets.find((dataset) => dataset.datasetId === datasetId)?.datasetName ??
                datasetId,
              value: datasetId,
            }))}
            onChange={(selected) =>
              set({ datasets: selected.flatMap(({ value }) => (value ? [value] : [])) })
            }
            data-test-subj="evalsLeaderboardDatasets"
          />
        </EuiFormRow>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiFormRow label={i18n.TIME_RANGE_LABEL}>
          <EuiSelect
            options={DAY_OPTIONS.map((value) => ({ value, text: i18n.getLastDaysOption(value) }))}
            value={filters.days}
            onChange={(event) => set({ days: Number(event.target.value) })}
          />
        </EuiFormRow>
      </EuiFlexItem>
      <EuiFlexItem grow={false} css={{ width: 260 }}>
        <EuiFormRow
          label={<Label label={i18n.PIPELINES_LABEL} tip={i18n.PIPELINES_HELP} />}
          fullWidth
        >
          <EuiComboBox
            fullWidth
            placeholder={i18n.PIPELINES_PLACEHOLDER}
            options={pipelineOptions}
            selectedOptions={selectedPipelines}
            onChange={(selected) => {
              const values = selected.flatMap(({ value }) => (value ? [value] : []));
              set({
                pipelines: values.filter((value) => value !== LOCAL_RUNS),
                includeLocalRuns: values.includes(LOCAL_RUNS),
              });
            }}
            data-test-subj="evalsLeaderboardPipelines"
          />
        </EuiFormRow>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiFormRow label={<Label label={i18n.BRANCH_LABEL} tip={i18n.BRANCH_HELP} />}>
          <BranchField branch={filters.branch} onChange={(branch) => set({ branch })} />
        </EuiFormRow>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiFormRow label={<Label label={i18n.RUNS_LABEL} tip={i18n.RUNS_HELP} />}>
          <EuiSelect
            options={[
              { value: ALL_RUNS, text: i18n.ALL_RUNS_OPTION },
              ...LATEST_RUN_OPTIONS.map((runs) => ({
                value: String(runs),
                text: i18n.getLatestRunsOption(runs),
              })),
            ]}
            value={filters.latestRuns === undefined ? ALL_RUNS : String(filters.latestRuns)}
            onChange={(event) =>
              set({
                latestRuns:
                  event.target.value === ALL_RUNS ? undefined : Number(event.target.value),
              })
            }
          />
        </EuiFormRow>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiFormRow label={<Label label={i18n.MIN_COVERAGE_LABEL} tip={i18n.MIN_COVERAGE_HELP} />}>
          <EuiSelect
            options={COVERAGE_OPTIONS.map((value) => ({ value, text: formatPercent(value) }))}
            value={filters.minCoverage}
            onChange={(event) => set({ minCoverage: Number(event.target.value) })}
          />
        </EuiFormRow>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
