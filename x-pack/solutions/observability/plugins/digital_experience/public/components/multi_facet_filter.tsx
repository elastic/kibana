/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { css } from '@emotion/react';
import { isEqual, xorWith } from 'lodash';
import {
  EuiButtonEmpty,
  EuiFilterButton,
  EuiPopover,
  EuiPopoverFooter,
  EuiPopoverTitle,
  EuiSelectable,
  EuiText,
  EuiToolTip,
  useGeneratedHtmlId,
  type EuiSelectableOption,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FILTER_VALUE_CAP } from '../../common/filter_values';
import type { FilterValue } from '../../common/filter_values';
import type { FacetBucket } from '../../common/sessions';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../ebt_constants';
import type { Formatters } from '../hooks/use_formatters';
import { FilterLimitNote } from './filter_limit_note';
import { filterSelectionTexts, filterSelectionTooltip } from './filter_pills';

const listCss = css({ inlineSize: 320 });

export const FILTER_OPTIONS_PLACEHOLDER = i18n.translate(
  'xpack.digitalExperience.multiFacetFilter.search',
  {
    defaultMessage: 'Filter options',
  }
);

export const NO_VALUES = i18n.translate('xpack.digitalExperience.multiFacetFilter.noValues', {
  defaultMessage: 'No values',
});

/** The empty list of a country filter: the collector only reports a country with GeoIP. */
export const NO_COUNTRY_VALUES = i18n.translate(
  'xpack.digitalExperience.multiFacetFilter.noCountryValues',
  {
    defaultMessage:
      'No countries in the selected time range. The country needs GeoIP processing at ingest.',
  }
);

export interface FacetRow {
  value: string;
  /** A selection outside the top buckets has an unknown count, not necessarily zero. */
  count?: number;
}

/** The facet's values with their counts, and the selected values that are not among them first. */
export const facetRows = (buckets: FacetBucket[], selected: readonly FilterValue[]): FacetRow[] => {
  const listed = new Set(buckets.map(({ key }) => key));
  return [
    ...selected.filter(({ value }) => !listed.has(value)).map(({ value }) => ({ value })),
    ...buckets.map(({ key, count }) => ({ value: key, count })),
  ];
};

/**
 * The rows of a facet as the options of an `EuiSelectable` with exclusions: an included value is
 * checked `on`, an excluded one `off`, and once the selection is full the other values are disabled.
 * The click on an included value excludes it, so its telemetry says so.
 */
export const facetSelectableOptions = ({
  rows,
  selected,
  formatNumber,
  ebtElement,
  'data-test-subj': dataTestSubj,
}: {
  rows: readonly FacetRow[];
  selected: readonly FilterValue[];
  formatNumber: Formatters['formatNumber'];
  ebtElement: string;
  'data-test-subj': string;
}): EuiSelectableOption[] => {
  // A value past the cap would be dropped, so the values left cannot be picked.
  const isFull = selected.length >= FILTER_VALUE_CAP;
  return rows.map(({ value, count }) => {
    const selection = selected.find((item) => item.value === value);
    return {
      key: value,
      label: value,
      checked: selection === undefined ? undefined : selection.exclude ? 'off' : 'on',
      disabled: isFull && selection === undefined,
      append:
        count === undefined ? undefined : (
          <EuiText size="xs" color="subdued">
            {formatNumber(count)}
          </EuiText>
        ),
      'data-test-subj': `${dataTestSubj}Option-${value}`,
      ...getEbtProps({
        action:
          selection?.exclude === false
            ? DIGITAL_EXPERIENCE_EBT_ACTIONS.EXCLUDE_FILTER_VALUE
            : DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
        element: ebtElement,
      }),
    };
  });
};

/**
 * `selected` once the option of `label` is checked as `checked`, as an `EuiSelectable` with
 * exclusions cycles it: included, then excluded, then neither.
 */
export const withCheckedFacetValue = (
  selected: readonly FilterValue[],
  { label, checked }: Pick<EuiSelectableOption, 'label' | 'checked'>
): FilterValue[] => {
  const rest = selected.filter(({ value }) => value !== label);
  return checked === undefined ? rest : [...rest, { value: label, exclude: checked === 'off' }];
};

const isSameSelection = (a: readonly FilterValue[], b: readonly FilterValue[]): boolean =>
  xorWith(a, b, isEqual).length === 0;

/**
 * A filter button of an `EuiFilterGroup` that lists the values of one facet with their counts, to
 * include or exclude several of them. The picks apply when the popover closes, so excluding a value,
 * which takes a second click on it, never narrows the page to it first. The button counts the
 * values, and its tooltip lists them.
 */
export function MultiFacetFilter({
  label,
  buckets,
  values,
  onChange,
  formatters: { formatNumber },
  isLoading,
  ebtElement,
  note,
  emptyMessage = NO_VALUES,
  'data-test-subj': dataTestSubj,
}: {
  label: string;
  buckets: FacetBucket[];
  values: FilterValue[];
  onChange: (values: FilterValue[]) => void;
  formatters: Pick<Formatters, 'formatNumber'>;
  isLoading: boolean;
  /** Names the filter in click telemetry. */
  ebtElement: string;
  /** What the filter leaves out, e.g. the data it does not narrow, shown below the values. */
  note?: string;
  /** What the list says when the time range has no values, e.g. why a facet is never reported. */
  emptyMessage?: string;
  'data-test-subj': string;
}) {
  // The picks and the selection they were made from; `undefined` while the popover is closed.
  const [draft, setDraft] = useState<{ from: FilterValue[]; picks: FilterValue[] }>();
  const popoverId = useGeneratedHtmlId({ prefix: dataTestSubj });
  const isOpen = draft !== undefined;
  // Picks from a selection the URL has since changed, e.g. by going back, are stale and dropped.
  const picks = draft && isSameSelection(draft.from, values) ? draft.picks : undefined;
  const selected = picks ?? values;
  const pick = (next: FilterValue[]) => setDraft({ from: values, picks: next });

  const closePopover = () => {
    if (picks !== undefined && !isSameSelection(picks, values)) {
      onChange(picks);
    }
    setDraft(undefined);
  };

  const options = facetSelectableOptions({
    rows: facetRows(buckets, selected),
    selected,
    formatNumber,
    ebtElement,
    'data-test-subj': dataTestSubj,
  });

  return (
    <EuiPopover
      id={popoverId}
      aria-label={label}
      isOpen={isOpen}
      closePopover={closePopover}
      panelPaddingSize="none"
      button={
        <EuiToolTip
          content={isOpen ? undefined : filterSelectionTooltip(filterSelectionTexts(label, values))}
        >
          <EuiFilterButton
            data-test-subj={dataTestSubj}
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_FILTER,
              element: ebtElement,
            })}
            iconType="chevronSingleDown"
            onClick={() => (isOpen ? closePopover() : pick(values))}
            isSelected={isOpen}
            hasActiveFilters={values.length > 0}
            numActiveFilters={values.length > 0 ? values.length : undefined}
          >
            {label}
          </EuiFilterButton>
        </EuiToolTip>
      }
    >
      <div css={listCss} data-test-subj={`${dataTestSubj}List`}>
        <EuiSelectable
          aria-label={label}
          searchable
          searchProps={{
            compressed: true,
            placeholder: FILTER_OPTIONS_PLACEHOLDER,
            'data-test-subj': `${dataTestSubj}Search`,
          }}
          allowExclusions
          options={options}
          onChange={(_options, _event, changedOption) =>
            pick(withCheckedFacetValue(selected, changedOption))
          }
          isLoading={isLoading}
          emptyMessage={emptyMessage}
          noMatchesMessage={NO_VALUES}
        >
          {(list, search) => (
            <>
              <EuiPopoverTitle paddingSize="s">{search}</EuiPopoverTitle>
              {list}
            </>
          )}
        </EuiSelectable>
        <FacetFilterFooter
          note={note}
          selectedCount={selected.length}
          onClear={() => pick([])}
          ebtElement={ebtElement}
          dataTestSubj={dataTestSubj}
        />
      </div>
    </EuiPopover>
  );
}

export function FacetFilterFooter({
  note,
  selectedCount,
  onClear,
  ebtElement,
  dataTestSubj,
}: {
  note?: string;
  selectedCount: number;
  onClear: () => void;
  ebtElement: string;
  dataTestSubj: string;
}) {
  if (note === undefined && !selectedCount) return null;
  return (
    <EuiPopoverFooter paddingSize="s">
      {note !== undefined && (
        <EuiText size="xs" color="subdued" data-test-subj={`${dataTestSubj}Note`}>
          {note}
        </EuiText>
      )}
      {selectedCount >= FILTER_VALUE_CAP && (
        <FilterLimitNote data-test-subj={`${dataTestSubj}LimitNote`} />
      )}
      {selectedCount > 0 && (
        <EuiButtonEmpty
          size="xs"
          flush="left"
          iconType="cross"
          onClick={onClear}
          data-test-subj={`${dataTestSubj}Clear`}
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLEAR_FILTERS,
            element: ebtElement,
          })}
        >
          {i18n.translate('xpack.digitalExperience.multiFacetFilter.clear', {
            defaultMessage: 'Clear selection',
          })}
        </EuiButtonEmpty>
      )}
    </EuiPopoverFooter>
  );
}
