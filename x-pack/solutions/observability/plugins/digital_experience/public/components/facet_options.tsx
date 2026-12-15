/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPopover,
  EuiSwitch,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { EBT_CLICK_ACTIONS, getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FILTER_VALUE_CAP, toggleFilterValue } from '../../common/filter_values';
import type { FilterValue } from '../../common/filter_values';
import type { FacetBucket } from '../../common/sessions';
import type { Formatters } from '../hooks/use_formatters';
import { usePersistedChoice } from '../hooks/use_persisted_choice';
import { FacetOptionRow } from './facet_option_row';

const NO_VALUES = i18n.translate('xpack.digitalExperience.multiFacetFilter.noValues', {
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

interface FacetRow {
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

const sortOptions = [
  {
    value: 'frequency',
    icon: 'sortDescending',
    text: i18n.translate('xpack.digitalExperience.multiFacetFilter.frequencyDropDownOptionLabel', {
      defaultMessage: 'Most frequent',
    }),
  },
  {
    value: 'asc',
    icon: 'sortUp',
    text: i18n.translate('xpack.digitalExperience.multiFacetFilter.ascendingDropDownOptionLabel', {
      defaultMessage: 'A–Z',
    }),
  },
  {
    value: 'desc',
    icon: 'sortDown',
    text: i18n.translate('xpack.digitalExperience.multiFacetFilter.descendingDropDownOptionLabel', {
      defaultMessage: 'Z–A',
    }),
  },
] as const;

const sortValues = sortOptions.map(({ value }) => value);

const compactFacets = new Set([
  'browser',
  'country',
  'os',
  'device',
  'method',
  'statusCode',
  'network',
  'osVersion',
  'release',
]);
// Leave room for the checkbox, count and exclude action in a half-width row.
const MAX_COMPACT_LABEL_LENGTH = 14;

function FacetSort({
  sort,
  onChange,
  ebtElement,
  dataTestSubj,
}: {
  sort: (typeof sortValues)[number];
  onChange: (value: string) => void;
  ebtElement: string;
  dataTestSubj: string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const current = sortOptions.find(({ value }) => value === sort) ?? sortOptions[0];
  const label = i18n.translate('xpack.digitalExperience.multiFacetFilter.sortButtonLabel', {
    defaultMessage: 'Sort options: {order}',
    values: { order: current.text },
  });

  return (
    <EuiPopover
      aria-label={label}
      anchorPosition="downRight"
      panelPaddingSize="none"
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      button={
        <EuiToolTip content={isOpen ? null : label}>
          <EuiButtonIcon
            size="xs"
            color="text"
            iconType={current.icon}
            aria-label={label}
            aria-haspopup="menu"
            aria-expanded={isOpen}
            onClick={() => setIsOpen((open) => !open)}
            data-test-subj={dataTestSubj}
            {...getEbtProps({ action: EBT_CLICK_ACTIONS.OPEN_ACTIONS, element: ebtElement })}
          />
        </EuiToolTip>
      }
    >
      <EuiContextMenuPanel
        items={sortOptions.map(({ value, text }) => (
          <EuiContextMenuItem
            key={value}
            role="menuitemradio"
            aria-checked={value === sort}
            icon={value === sort ? 'check' : 'empty'}
            onClick={() => {
              onChange(value);
              setIsOpen(false);
            }}
            {...getEbtProps({ action: EBT_CLICK_ACTIONS.SET_SORT_OPTION, element: ebtElement })}
          >
            {text}
          </EuiContextMenuItem>
        ))}
      />
    </EuiPopover>
  );
}

export interface FacetOptionsProps {
  name: string;
  buckets: FacetBucket[];
  values: FilterValue[];
  onChange: (values: FilterValue[]) => void;
  formatters: Pick<Formatters, 'formatNumber'>;
  ebtElement: string;
  'data-test-subj': string;
  search: string;
  isLoading?: boolean;
  isFreeText?: boolean;
}

export function FacetOptions({
  name,
  buckets,
  values,
  onChange,
  formatters: { formatNumber },
  ebtElement,
  'data-test-subj': dataTestSubj,
  search,
  isLoading = false,
  isFreeText = false,
}: FacetOptionsProps) {
  const { euiTheme } = useEuiTheme();
  const id = useGeneratedHtmlId({ prefix: dataTestSubj });
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [sort, setSort] = usePersistedChoice(
    `xpack.digitalExperience.filters.sort.${name}`,
    sortValues,
    'frequency'
  );
  const isFull = values.length >= FILTER_VALUE_CAP;
  const selections = useMemo(() => new Map(values.map((item) => [item.value, item])), [values]);

  useEffect(() => {
    if (values.length === 0 || isFreeText) {
      setSelectedOnly(false);
    }
  }, [values.length, isFreeText]);

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const options = facetRows(buckets, values).filter(
      ({ value }) =>
        (isFreeText || !selectedOnly || selections.has(value)) &&
        value.toLowerCase().includes(needle)
    );
    if (isFreeText) return options;
    if (sort === 'frequency') {
      // Keep unlisted selections pinned ahead of the ranked buckets.
      return options.sort(
        (a, b) => (b.count ?? Number.MAX_SAFE_INTEGER) - (a.count ?? Number.MAX_SAFE_INTEGER)
      );
    }
    const direction = sort === 'asc' ? 1 : -1;
    return options.sort((a, b) => direction * a.value.localeCompare(b.value));
  }, [buckets, values, search, selectedOnly, isFreeText, selections, sort]);

  const canUseColumns =
    !isFreeText &&
    compactFacets.has(name) &&
    rows.length > 1 &&
    rows.every(({ value, count }) => value.length <= MAX_COMPACT_LABEL_LENGTH && count !== 0);

  return (
    <>
      {!isFreeText && (
        <EuiFlexGroup
          alignItems="center"
          justifyContent="spaceBetween"
          responsive={false}
          gutterSize="s"
          css={css({ padding: euiTheme.size.s })}
        >
          <EuiFlexItem grow={false}>
            <EuiSwitch
              compressed
              labelProps={{ id: `${id}-selectedOnlyLabel` }}
              label={i18n.translate('xpack.digitalExperience.multiFacetFilter.selectedOnlyLabel', {
                defaultMessage: 'Selected only ({count})',
                values: { count: values.length },
              })}
              checked={selectedOnly}
              disabled={values.length === 0}
              onChange={(event) => setSelectedOnly(event.target.checked)}
              data-test-subj={`${dataTestSubj}SelectedOnly`}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <FacetSort
              sort={sort}
              onChange={setSort}
              ebtElement={ebtElement}
              dataTestSubj={`${dataTestSubj}Sort`}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      )}
      <div
        data-test-subj={`${dataTestSubj}Values`}
        css={[
          { maxBlockSize: 288, overflowY: 'auto' },
          canUseColumns && {
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr)',
            columnGap: euiTheme.size.l,
            '@container facetFlyout (min-width: 480px)': {
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            },
          },
        ]}
      >
        {rows.length === 0 ? (
          <EuiText size="s" color="subdued" css={css({ padding: euiTheme.size.m })}>
            {NO_VALUES}
          </EuiText>
        ) : (
          rows.map(({ value, count }, index) => {
            const selection = selections.get(value);
            return (
              <FacetOptionRow
                key={value}
                id={`${id}-${index}`}
                label={value}
                count={isLoading || count === undefined ? undefined : formatNumber(count)}
                isIncluded={selection !== undefined && !selection.exclude}
                isExcluded={selection?.exclude === true}
                isUnavailable={!isLoading && selection !== undefined && count === 0}
                isDisabled={isFull && selection === undefined}
                onInclude={() => onChange(toggleFilterValue(values, value, false))}
                onExclude={() => onChange(toggleFilterValue(values, value, true))}
                ebtElement={ebtElement}
                data-test-subj={`${dataTestSubj}Option-${value}`}
              />
            );
          })
        )}
      </div>
    </>
  );
}
