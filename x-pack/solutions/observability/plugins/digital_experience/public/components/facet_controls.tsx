/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiFilterButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiText,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { FilterValue } from '../../common/filter_values';
import type { FacetBucket } from '../../common/sessions';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../ebt_constants';
import type { Formatters } from '../hooks/use_formatters';
import { filterPillText, MultiFacetFilter } from './multi_facet_filter';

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

export const PILL_VALUES_SHOWN = 3;

/** Exclusions stay separate so a single click never removes both sides of a filter. */
export const facetPillGroups = <Name extends string>(
  names: readonly Name[],
  filters: FacetValues<Name>,
  isSplit = false
) =>
  names.flatMap((name) =>
    [false, true].flatMap((exclude) => {
      const values = (filters[name] ?? [])
        .filter((item) => item.exclude === exclude)
        .map(({ value }) => value);
      if (isSplit) {
        return values.map((value) => ({ name, exclude, values: [value] }));
      }
      return values.length > 0 ? [{ name, exclude, values }] : [];
    })
  );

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
  const pills = facetPillGroups(names, filters, isSplit);
  if (!pills.length && !showClear) return null;
  const remove = (name: Name, values: string[], exclude: boolean) =>
    setFilter(
      name,
      (filters[name] ?? []).filter(
        (item) => item.exclude !== exclude || !values.includes(item.value)
      )
    );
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
      <EuiFlexGroup
        gutterSize="xs"
        alignItems="center"
        wrap
        responsive={false}
        data-test-subj={`${prefix}Pills`}
      >
        {pills.map(({ name, exclude, values }) => {
          const label = labels[name];
          const fullText = filterPillText({ label, values, exclude });
          const preview = filterPillText({
            label,
            values: values.slice(0, PILL_VALUES_SHOWN),
            exclude,
          });
          const hidden = values.length - PILL_VALUES_SHOWN;
          const testSubj = isSplit
            ? `${name}-${values[0]}`
            : `${name}${exclude ? '-excluded' : ''}`;
          return (
            <EuiFlexItem grow={false} key={testSubj} css={{ maxInlineSize: '100%' }}>
              <EuiBadge
                color={exclude ? 'danger' : 'hollow'}
                iconType="cross"
                iconSide="right"
                iconOnClick={() => remove(name, values, exclude)}
                iconOnClickAriaLabel={i18n.translate(
                  'xpack.digitalExperience.overview.filters.removePillLabel',
                  {
                    defaultMessage: 'Remove {filter}',
                    values: { filter: fullText },
                  }
                )}
                title={fullText}
                css={{ maxInlineSize: 'min(28em, 100%)' }}
                data-test-subj={`${prefix}Pill-${testSubj}`}
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                  element: elements[name],
                })}
              >
                <span css={{ display: 'flex', minInlineSize: 0, gap: '0.25em' }}>
                  <span
                    css={{
                      minInlineSize: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {preview}
                  </span>
                  {hidden > 0 && (
                    <span
                      css={{ flexShrink: 0 }}
                      data-test-subj={`${prefix}PillMore`}
                    >{`+${hidden}`}</span>
                  )}
                </span>
              </EuiBadge>
            </EuiFlexItem>
          );
        })}
        {children}
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            data-test-subj={`${prefix}ClearFilters`}
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLEAR_FILTERS,
              element: actions.CLEAR_FILTERS,
            })}
            size="xs"
            iconType="cross"
            onClick={onClear}
          >
            {i18n.translate('xpack.digitalExperience.overview.filters.clearButtonLabel', {
              defaultMessage: 'Clear filters',
            })}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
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
            onClick={() => remove(missing.name, [missing.value], false)}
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
