/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButton,
  EuiComboBox,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiForm,
  EuiFormRow,
  EuiNotificationBadge,
  EuiPopover,
  EuiPopoverTitle,
  EuiSelect,
  EuiSwitch,
  useGeneratedHtmlId,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import { formatPercent } from './leaderboard_helpers';
import * as i18n from './translations';

export interface AdvancedFilters {
  branch: string;
  ciOnly: boolean;
  latestRuns?: number;
  minCoverage: number;
}

export const DEFAULT_ADVANCED_FILTERS: AdvancedFilters = {
  branch: 'main',
  ciOnly: true,
  latestRuns: undefined,
  minCoverage: 0.8,
};

const DAY_OPTIONS = [7, 14, 30, 60, 90] as const;
const LATEST_RUN_OPTIONS = [1, 3, 5] as const;
const COVERAGE_OPTIONS = [0.5, 0.7, 0.8, 0.9, 1] as const;
const ALL_RUNS = 'all';

const countChanged = (filters: AdvancedFilters): number =>
  (Object.keys(DEFAULT_ADVANCED_FILTERS) as Array<keyof AdvancedFilters>).filter(
    (key) => filters[key] !== DEFAULT_ADVANCED_FILTERS[key]
  ).length;

const AdvancedPopover: React.FC<{
  filters: AdvancedFilters;
  onChange: (filters: AdvancedFilters) => void;
}> = ({ filters, onChange }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [branchDraft, setBranchDraft] = useState(filters.branch);
  const titleId = useGeneratedHtmlId();
  const changed = countChanged(filters);
  const commitBranch = () => onChange({ ...filters, branch: branchDraft.trim() });

  return (
    <EuiPopover
      aria-labelledby={titleId}
      isOpen={isOpen}
      closePopover={() => {
        commitBranch();
        setIsOpen(false);
      }}
      anchorPosition="downRight"
      button={
        <EuiButton
          color="text"
          iconType="controls"
          onClick={() => setIsOpen((open) => !open)}
          data-test-subj="evalsLeaderboardAdvanced"
        >
          {i18n.ADVANCED_BUTTON}
          {changed > 0 && (
            <>
              {' '}
              <EuiNotificationBadge color="subdued">{changed}</EuiNotificationBadge>
            </>
          )}
        </EuiButton>
      }
    >
      <EuiPopoverTitle id={titleId}>{i18n.ADVANCED_BUTTON}</EuiPopoverTitle>
      <EuiForm component="div" css={{ width: 360 }}>
        <EuiFormRow label={i18n.BRANCH_LABEL} helpText={i18n.BRANCH_HELP}>
          <EuiFieldText
            value={branchDraft}
            onChange={(event) => setBranchDraft(event.target.value)}
            onBlur={commitBranch}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                commitBranch();
              }
            }}
          />
        </EuiFormRow>
        <EuiFormRow label={i18n.RUNS_LABEL} helpText={i18n.RUNS_HELP}>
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
              onChange({
                ...filters,
                latestRuns:
                  event.target.value === ALL_RUNS ? undefined : Number(event.target.value),
              })
            }
          />
        </EuiFormRow>
        <EuiFormRow label={i18n.MIN_COVERAGE_LABEL} helpText={i18n.MIN_COVERAGE_HELP}>
          <EuiSelect
            options={COVERAGE_OPTIONS.map((value) => ({ value, text: formatPercent(value) }))}
            value={filters.minCoverage}
            onChange={(event) => onChange({ ...filters, minCoverage: Number(event.target.value) })}
          />
        </EuiFormRow>
        <EuiFormRow helpText={i18n.CI_ONLY_HELP}>
          <EuiSwitch
            label={i18n.CI_ONLY_LABEL}
            checked={filters.ciOnly}
            onChange={(event) => onChange({ ...filters, ciOnly: event.target.checked })}
          />
        </EuiFormRow>
      </EuiForm>
    </EuiPopover>
  );
};

export const LeaderboardFilterBar: React.FC<{
  availableSuites: string[];
  selectedSuites: string[];
  onSuitesChange: (suites: string[]) => void;
  days: number;
  onDaysChange: (days: number) => void;
  advanced: AdvancedFilters;
  onAdvancedChange: (filters: AdvancedFilters) => void;
}> = ({
  availableSuites,
  selectedSuites,
  onSuitesChange,
  days,
  onDaysChange,
  advanced,
  onAdvancedChange,
}) => {
  const options = [...new Set([...availableSuites, ...selectedSuites])]
    .sort()
    .map((suiteId): EuiComboBoxOptionOption<string> => ({ label: suiteId, value: suiteId }));

  return (
    <EuiFlexGroup gutterSize="m" alignItems="flexEnd" responsive={false} wrap>
      <EuiFlexItem css={{ minWidth: 320 }}>
        <EuiFormRow label={i18n.SUITES_LABEL} fullWidth>
          <EuiComboBox
            fullWidth
            placeholder={i18n.SUITES_PLACEHOLDER}
            options={options}
            selectedOptions={selectedSuites.map((suiteId) => ({ label: suiteId, value: suiteId }))}
            onChange={(selected) => onSuitesChange(selected.map(({ label }) => label))}
            data-test-subj="evalsLeaderboardSuites"
          />
        </EuiFormRow>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiFormRow label={i18n.TIME_RANGE_LABEL}>
          <EuiSelect
            options={DAY_OPTIONS.map((value) => ({ value, text: i18n.getLastDaysOption(value) }))}
            value={days}
            onChange={(event) => onDaysChange(Number(event.target.value))}
          />
        </EuiFormRow>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <AdvancedPopover filters={advanced} onChange={onAdvancedChange} />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
