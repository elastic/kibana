/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonEmpty, EuiFilterButton, EuiIcon, EuiText } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { FilterValue } from '../../common/filter_values';
import type { FacetBucket } from '../../common/sessions';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../ebt_constants';
import type { Formatters } from '../hooks/use_formatters';
import { FilterPills } from './filter_pills';
import { MultiFacetFilter } from './multi_facet_filter';

export type FacetValues<Name extends string> = Partial<Record<Name, FilterValue[]>>;

export const FILTERS_TOO_LONG = i18n.translate(
  'xpack.digitalExperience.filters.tooLongErrorMessage',
  {
    defaultMessage: 'The selected values are too long for a URL. Remove a value and try again.',
  }
);

export interface FacetConfig<Name extends string> {
  prefix: string;
  buttonPrefix: string;
  names: readonly Name[];
  pinned: readonly Name[];
  labels: Record<Name, string>;
  elements: Record<Name, string>;
  notes?: Partial<Record<Name, string>>;
  actions: {
    ALL_FILTERS: string;
    ALL_FILTERS_APPLY: string;
    ALL_FILTERS_CANCEL: string;
    ALL_FILTERS_RESET: string;
    CLEAR_FILTERS: string;
  };
}

export interface FacetProps<Name extends string> {
  config: FacetConfig<Name>;
  filters: FacetValues<Name>;
  options?: Record<Name, FacetBucket[]>;
  isLoading?: boolean;
}

/** Keep active filters first when space runs out, without changing their relative order. */
export const limitFilters = <Name extends string>(
  names: readonly Name[],
  filters: Partial<Record<Name, FilterValue[] | boolean>>,
  count: number
): Name[] => {
  const isSelected = (name: Name) => {
    const value = filters[name];
    return typeof value === 'boolean' ? value : Boolean(value?.length);
  };
  const kept = new Set(
    [...names.filter(isSelected), ...names.filter((name) => !isSelected(name))].slice(
      0,
      Math.max(0, count)
    )
  );
  return names.filter((name) => kept.has(name));
};

export const countSelectedValues = <Name extends string>(filters: FacetValues<Name>): number =>
  Object.keys(filters).reduce((total, name) => total + (filters[name as Name]?.length ?? 0), 0);

export function FacetButtons<Name extends string>({
  config,
  names,
  options,
  filters,
  setFilter,
  onOpenAllFilters,
  isLoading,
  formatters,
  additionalCount = 0,
  children,
}: FacetProps<Name> & {
  names: readonly Name[];
  setFilter: (name: Name, values: FilterValue[]) => void;
  onOpenAllFilters: () => void;
  formatters: Pick<Formatters, 'formatNumber'>;
  additionalCount?: number;
  children?: React.ReactNode;
}) {
  const { prefix, elements, labels, actions, notes } = config;
  const selectedCount = countSelectedValues(filters) + additionalCount;
  return (
    <>
      {children}
      {names.map((name) => (
        <MultiFacetFilter
          key={name}
          name={name}
          data-test-subj={`${config.buttonPrefix}-${name}`}
          ebtElement={elements[name]}
          label={labels[name]}
          note={notes?.[name]}
          buckets={options?.[name] ?? []}
          values={filters[name] ?? []}
          onChange={(values) => setFilter(name, values)}
          formatters={formatters}
          isLoading={Boolean(isLoading)}
        />
      ))}
      <EuiFilterButton
        data-test-subj={`${prefix}AllFilters`}
        {...getEbtProps({
          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_FILTER,
          element: actions.ALL_FILTERS,
        })}
        iconType="controls"
        hasActiveFilters={selectedCount > 0}
        numActiveFilters={selectedCount || undefined}
        onClick={onOpenAllFilters}
      >
        {i18n.translate('xpack.digitalExperience.overview.filters.allFiltersLabel', {
          defaultMessage: 'All filters',
        })}
      </EuiFilterButton>
    </>
  );
}

export function FacetPills<Name extends string>({
  config,
  filters,
  setFilter,
  onClear,
  isSplit = false,
  options,
  isLoading,
  children,
  showClear = false,
}: FacetProps<Name> & {
  setFilter: (name: Name, values: FilterValue[]) => void;
  onClear: () => void;
  isSplit?: boolean;
  children?: React.ReactNode;
  showClear?: boolean;
}) {
  const { prefix, labels, elements, actions, names } = config;
  // Top terms may omit a valid selection. Only an explicit zero confirms there are no matches.
  const missing =
    !isLoading &&
    options &&
    names.flatMap((name) =>
      (filters[name] ?? [])
        .filter(
          ({ value, exclude }) =>
            !exclude && options[name]?.some(({ key, count }) => key === value && count === 0)
        )
        .map(({ value }) => ({ name, value }))
    )[0];
  return (
    <>
      <FilterPills
        names={names}
        labels={labels}
        ebtElements={elements}
        clearEbtElement={actions.CLEAR_FILTERS}
        testSubjPrefix={prefix}
        filters={filters}
        setFilter={setFilter}
        onClear={onClear}
        isSplit={isSplit}
        showClear={showClear}
      >
        {children}
      </FilterPills>
      {missing && (
        <EuiText
          size="xs"
          role="status"
          data-test-subj={`${prefix}Unavailable`}
          css={{ overflowWrap: 'anywhere' }}
        >
          <EuiIcon type="warning" color="warning" aria-hidden={true} />{' '}
          {i18n.translate('xpack.digitalExperience.filters.unavailableDescription', {
            defaultMessage:
              '{label}: {value} has no matches with the current filters and time range.',
            values: { label: labels[missing.name], value: missing.value },
          })}{' '}
          <EuiButtonEmpty
            data-test-subj="digitalExperienceFacetPillsRemoveButton"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: elements[missing.name],
            })}
            size="xs"
            onClick={() =>
              setFilter(
                missing.name,
                (filters[missing.name] ?? []).filter(
                  ({ value, exclude }) => exclude || value !== missing.value
                )
              )
            }
          >
            {i18n.translate('xpack.digitalExperience.filters.removeButtonLabel', {
              defaultMessage: 'Remove',
            })}
          </EuiButtonEmpty>
        </EuiText>
      )}
    </>
  );
}
