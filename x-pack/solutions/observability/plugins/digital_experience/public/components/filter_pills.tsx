/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { type ReactNode } from 'react';
import { css } from '@emotion/react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { FilterValue } from '../../common/filter_values';
import type { FilterSelection } from '../../common/filters_param';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../ebt_constants';
import { ClearFiltersButton } from './clear_filters_button';

/**
 * The text of the values of one filter that are all included or all excluded, e.g. "Browser:
 * Chrome, Edge", or "NOT Browser: Chrome, Edge" when excluded, as the pills of Discover.
 */
export const filterPillText = ({
  label,
  values,
  exclude,
}: {
  label: string;
  values: readonly string[];
  exclude: boolean;
}): string =>
  exclude
    ? i18n.translate('xpack.digitalExperience.multiFacetFilter.excludedPill', {
        defaultMessage: 'NOT {label}: {values}',
        values: { label, values: values.join(', ') },
      })
    : i18n.translate('xpack.digitalExperience.multiFacetFilter.includedPill', {
        defaultMessage: '{label}: {values}',
        values: { label, values: values.join(', ') },
      });

/** The texts of one filter's values: its included ones, then its excluded ones (`filterPillText`). */
export const filterSelectionTexts = (label: string, values: readonly FilterValue[]): string[] =>
  [false, true].flatMap((exclude) => {
    const picked = values.filter((item) => item.exclude === exclude).map(({ value }) => value);
    return picked.length > 0 ? [filterPillText({ label, values: picked, exclude })] : [];
  });

export function FilterPill({
  text,
  exclude = false,
  onRemove,
  ebtElement,
  'data-test-subj': testSubj,
  children,
}: {
  text: string;
  exclude?: boolean;
  onRemove: () => void;
  ebtElement: string;
  'data-test-subj': string;
  children?: ReactNode;
}) {
  return (
    <EuiFlexItem grow={false} css={{ maxInlineSize: '100%' }}>
      <EuiBadge
        color={exclude ? 'danger' : 'hollow'}
        iconType="cross"
        iconSide="right"
        iconOnClick={onRemove}
        iconOnClickAriaLabel={i18n.translate(
          'xpack.digitalExperience.filterPills.removePillLabel',
          {
            defaultMessage: 'Remove {filter}',
            values: { filter: text },
          }
        )}
        title={text}
        css={css({ maxInlineSize: 'min(28em, 100%)' })}
        data-test-subj={testSubj}
        {...getEbtProps({
          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
          element: ebtElement,
        })}
      >
        {children ?? text}
      </EuiBadge>
    </EuiFlexItem>
  );
}

/** The values of one filter shown on a pill: all included, or all excluded. */
export interface FilterPillGroup<TName extends string> {
  name: TName;
  exclude: boolean;
  values: string[];
}

/** How many values a pill lists before it ends in how many more there are. */
export const PILL_VALUES_SHOWN = 3;

/**
 * The pills for `filters`, in the order of `names`: one per filter for its included values and one
 * for its excluded values, so a filter with many values takes one pill, and an exclusion, which
 * drops data, stays apart. With `isSplit`, one pill per value, for where nothing else lets a single
 * value be removed.
 */
export const groupFilterPillsOf = <TName extends string>(
  names: readonly TName[],
  filters: FilterSelection<TName>,
  isSplit = false
): Array<FilterPillGroup<TName>> =>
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

const pillTextCss = css({
  display: 'flex',
  minInlineSize: 0,
  gap: '0.25em',
});
const pillPreviewCss = css({
  minInlineSize: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});

/**
 * The values the filters select, as one pill per filter (and one more for its exclusions) that
 * removes those values, and the button that clears all the filters. Nothing shows while no filter
 * has a value. With `isSplit`, each value has a pill of its own.
 */
export function FilterPills<TName extends string>({
  names,
  labels,
  ebtElements,
  clearEbtElement,
  testSubjPrefix,
  filters,
  setFilter,
  onClear,
  isSplit = false,
  children,
  showClear = false,
}: {
  names: readonly TName[];
  labels: Readonly<Record<TName, string>>;
  /** Names each filter in click telemetry. */
  ebtElements: Readonly<Record<TName, string>>;
  clearEbtElement: string;
  /** Starts the test subjects, e.g. `digitalExperienceOverview` for `digitalExperienceOverviewPills`. */
  testSubjPrefix: string;
  filters: FilterSelection<TName>;
  setFilter: (name: TName, values: FilterValue[]) => void;
  onClear: () => void;
  isSplit?: boolean;
  children?: ReactNode;
  showClear?: boolean;
}) {
  const pills = groupFilterPillsOf(names, filters, isSplit);
  const canClear = pills.length > 0 || showClear;
  if (!canClear && !children) {
    return null;
  }

  return (
    <EuiFlexGroup
      gutterSize="xs"
      alignItems="center"
      wrap
      responsive={false}
      data-test-subj={`${testSubjPrefix}Pills`}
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
        const testSubj = isSplit ? `${name}-${values[0]}` : `${name}${exclude ? '-excluded' : ''}`;
        return (
          <FilterPill
            key={testSubj}
            text={fullText}
            exclude={exclude}
            ebtElement={ebtElements[name]}
            onRemove={() =>
              setFilter(
                name,
                (filters[name] ?? []).filter(
                  (item) => item.exclude !== exclude || !values.includes(item.value)
                )
              )
            }
            data-test-subj={`${testSubjPrefix}Pill-${testSubj}`}
          >
            {/* The preview gives way to a long value, never the count of the others. */}
            <span css={pillTextCss}>
              <span css={pillPreviewCss}>{preview}</span>
              {hidden > 0 && (
                <span css={{ flexShrink: 0 }} data-test-subj={`${testSubjPrefix}PillMore`}>
                  {`+${hidden}`}
                </span>
              )}
            </span>
          </FilterPill>
        );
      })}
      {children}
      {canClear && (
        <EuiFlexItem grow={false}>
          <ClearFiltersButton
            onClear={onClear}
            ebtElement={clearEbtElement}
            data-test-subj={`${testSubjPrefix}ClearFilters`}
          />
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
}
