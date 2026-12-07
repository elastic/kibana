/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import {
  EuiFilterButton,
  EuiNotificationBadge,
  EuiPopover,
  EuiSelectable,
  EuiText,
  useEuiTheme,
  type EuiSelectableOption,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { useFetchInvestigationTeams } from '../../data/investigations/use_fetch_investigation_teams';
import { useTeams } from '../../data/ownership/use_ownership';

const TEAM_LABEL = i18n.translate('xpack.nightshift.teamFilter.label', { defaultMessage: 'Team' });
const NO_TEAM = i18n.translate('xpack.nightshift.teamFilter.noTeam', {
  defaultMessage: 'No team',
});
const SEARCH_PLACEHOLDER = i18n.translate('xpack.nightshift.teamFilter.searchPlaceholder', {
  defaultMessage: 'Search teams',
});
const EMPTY = i18n.translate('xpack.nightshift.teamFilter.empty', {
  defaultMessage: 'No teams yet',
});

/** The filter value for investigations without a team. */
export const NO_TEAM_VALUE = 'none';

interface TeamFilterProps {
  selected: string[];
  onChange: (selected: string[]) => void;
  testSubject: string;
}

/**
 * Filter by owning team. Options are the teams in the ownership records (by name), each with how
 * many investigations it has, plus "No team" for investigations nobody owns.
 */
export const TeamFilter = ({ selected, onChange, testSubject }: TeamFilterProps) => {
  const { euiTheme } = useEuiTheme();
  const [isOpen, setIsOpen] = useState(false);
  const { counts, none, isLoading } = useFetchInvestigationTeams();
  const { data } = useTeams();

  const options = useMemo<Array<EuiSelectableOption<{ value?: string }>>>(() => {
    const names = new Map((data?.teams ?? []).map((team) => [team.slug, team.name]));
    const countOf = new Map(counts.map(({ team, count }) => [team, count]));
    // A team stays listed when it has investigations or is already selected, even if it has none now.
    const slugs = new Set([...countOf.keys(), ...selected.filter((s) => s !== NO_TEAM_VALUE)]);
    const rows = [...slugs]
      .map((slug) => ({ slug, name: names.get(slug) ?? slug, count: countOf.get(slug) ?? 0 }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    const toOption = (value: string, label: string, count: number) => ({
      key: value,
      value,
      label,
      checked: selected.includes(value) ? ('on' as const) : undefined,
      append: (
        <EuiNotificationBadge color="subdued" size="s">
          {count}
        </EuiNotificationBadge>
      ),
      'data-test-subj': `${testSubject}Option-${value}`,
    });
    return [
      ...rows.map(({ slug, name, count }) => toOption(slug, name, count)),
      toOption(NO_TEAM_VALUE, NO_TEAM, none),
    ];
  }, [counts, data?.teams, none, selected, testSubject]);

  return (
    <EuiPopover
      aria-label={TEAM_LABEL}
      button={
        <EuiFilterButton
          data-test-subj={`${testSubject}Button`}
          iconType="chevronSingleDown"
          isSelected={isOpen}
          numFilters={counts.length}
          hasActiveFilters={selected.length > 0}
          numActiveFilters={selected.length}
          onClick={() => setIsOpen((current) => !current)}
        >
          {TEAM_LABEL}
        </EuiFilterButton>
      }
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
    >
      <EuiSelectable<{ value?: string }>
        aria-label={TEAM_LABEL}
        searchable
        searchProps={{
          placeholder: SEARCH_PLACEHOLDER,
          compressed: true,
          'data-test-subj': `${testSubject}Search`,
        }}
        options={options}
        isLoading={isLoading}
        emptyMessage={
          <EuiText size="s" color="subdued" textAlign="center">
            {EMPTY}
          </EuiText>
        }
        onChange={(next) =>
          onChange(
            next
              .filter(({ checked, value }) => checked === 'on' && value)
              .map(({ value }) => value as string)
          )
        }
        listProps={{ isVirtualized: options.length > 50, bordered: false }}
        height={options.length > 8 ? 320 : undefined}
      >
        {(list, search) => (
          <div
            css={css`
              inline-size: ${euiTheme.base * 20}px;
            `}
          >
            <div
              css={css`
                padding: ${euiTheme.size.s};
              `}
            >
              {search}
            </div>
            {list}
          </div>
        )}
      </EuiSelectable>
    </EuiPopover>
  );
};
