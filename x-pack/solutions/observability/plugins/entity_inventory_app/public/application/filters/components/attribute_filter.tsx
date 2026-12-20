/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import type { TimeRange } from '@kbn/es-query';
import { MAX_FILTER_VALUES } from '@kbn/entity-inventory-plugin/common';
import { useDebouncedValue } from '@kbn/react-hooks';
import { ENTITY_INVENTORY_EBT_ELEMENTS } from '../../../ebt_constants';
import { FilterSelect } from './filter_select';
import {
  VALUES_ERROR_MESSAGE,
  getMatchesTruncatedHint,
  getTruncatedCountLabel,
  getValuesTruncatedHint,
} from '../translations';
import { useAttributeValues } from '../hooks/use_attribute_values';
import type { AttributeValuesParams } from '../hooks/use_attribute_values';
import { matchesSearch } from '../utils/matches_search';

const SEARCH_DEBOUNCE_MS = 300;

interface AttributeFilterProps {
  attribute: string;
  label: string;
  types: string[];
  filters: Record<string, string[]>;
  timeRange: TimeRange;
  searchBar?: AttributeValuesParams['searchBar'];
  selected: string[];
  onChange: (selected: string[]) => void;
}

export function AttributeFilter({
  attribute,
  label,
  types,
  filters,
  timeRange,
  searchBar,
  selected,
  onChange,
}: AttributeFilterProps) {
  const [searchText, setSearchText] = useState('');
  const search = useDebouncedValue(searchText, SEARCH_DEBOUNCE_MS);
  const isSearchEmpty = searchText.trim() === '';
  const {
    values,
    invalidSelections,
    isLoading,
    error,
    canSearchOnServer,
    isTruncated,
    totalValues,
    isTotalExact,
  } = useAttributeValues({
    attribute,
    types,
    filters,
    selected,
    timeRange,
    search: isSearchEmpty ? '' : search,
    searchBar,
  });
  const isSearchPending = canSearchOnServer && !isSearchEmpty && searchText !== search;
  const isBusy = isLoading || isSearchPending;
  const matchCount = isSearchEmpty
    ? undefined
    : values.filter((value) => matchesSearch(value, searchText)).length;
  const countLabel = (count: number, isExact: boolean) =>
    isExact ? count : getTruncatedCountLabel(count);
  let badge: number | string | null = null;
  if (matchCount !== undefined) {
    badge = countLabel(matchCount, !isTruncated);
  } else if (totalValues !== undefined) {
    badge = countLabel(totalValues, isTotalExact);
  }
  const hint =
    isTruncated && !isBusy && matchCount !== 0
      ? (isSearchEmpty ? getValuesTruncatedHint : getMatchesTruncatedHint)(values.length)
      : undefined;

  const options = useMemo(() => values.map((value) => ({ name: value, label: value })), [values]);

  return (
    <FilterSelect
      label={label}
      options={options}
      invalidOptions={invalidSelections}
      selected={selected}
      onChange={onChange}
      onSearchChange={setSearchText}
      isLoading={isBusy}
      badge={badge}
      hint={hint}
      maxSelected={MAX_FILTER_VALUES}
      errorMessage={error ? VALUES_ERROR_MESSAGE : undefined}
      ebt={{ element: ENTITY_INVENTORY_EBT_ELEMENTS.FILTER_BAR, detail: attribute }}
      data-test-subj={`entityInventoryAttributeFilter-${attribute}`}
    />
  );
}
