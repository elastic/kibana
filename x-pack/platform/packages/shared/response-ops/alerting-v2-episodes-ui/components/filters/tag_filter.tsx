/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { EuiFilterButton, EuiPopover } from '@elastic/eui';
import { useDebouncedValue } from '@kbn/react-hooks';
import type { HttpStart } from '@kbn/core-http-browser';
import type { ExpressionsStart } from '@kbn/expressions-plugin/public';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import type { TimeRange } from '@kbn/es-query';
import { useFetchEpisodeTagOptions } from '../../hooks/use_fetch_episode_tag_options';
import { mergeTagOptions } from '../../utils/merge_tag_options';
import { TAG_FILTER_SEARCH_LIMIT } from '../../constants';
import { InlineFilterPopover } from './inline_filter_popover';
import * as i18n from './translations';

const TAG_SEARCH_DEBOUNCE_MS = 250;

interface AlertEpisodesTagFilterProps {
  selectedTags?: string[] | null;
  onTagsChange: (tags: string[] | undefined) => void;
  /** Rule tags already known to the host, such as those of the rules behind the listed alerts. */
  ruleTags?: string[];
  services: { expressions: ExpressionsStart; http: HttpStart; spaces: SpacesPluginStart };
  timeRange: TimeRange;
  'data-test-subj'?: string;
}

const toOptions = (tags: string[]) => tags.map((tag) => ({ label: tag, value: tag }));

const NO_TAGS: string[] = [];

const NO_MATCH = -1;

/** Exact matches rank first, then prefix matches, then matches anywhere in the tag. */
const getMatchRank = (tag: string, query: string): number => {
  if (tag === query) return 0;
  if (tag.startsWith(query)) return 1;
  if (tag.includes(query)) return 2;
  return NO_MATCH;
};

export function AlertEpisodesTagFilter({
  selectedTags,
  onTagsChange,
  ruleTags = NO_TAGS,
  services,
  timeRange,
  'data-test-subj': dataTestSubj = 'tagFilter',
}: AlertEpisodesTagFilterProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, TAG_SEARCH_DEBOUNCE_MS).trim();

  const { data: defaultOptions, isLoading } = useFetchEpisodeTagOptions({ services, timeRange });
  const { data: searchOptions, isLoading: isSearchLoading } = useFetchEpisodeTagOptions({
    services,
    timeRange,
    search: debouncedSearch,
  });
  const tagOptions = defaultOptions?.tags ?? NO_TAGS;
  const searchedTags = searchOptions?.tags ?? NO_TAGS;
  const isIncomplete = debouncedSearch ? searchOptions?.isIncomplete : defaultOptions?.isIncomplete;

  const selectedValues = useMemo(() => selectedTags ?? [], [selectedTags]);

  const knownTags = useMemo(
    () => mergeTagOptions([...tagOptions, ...ruleTags]),
    [tagOptions, ruleTags]
  );

  const defaultTags = useMemo(
    () => mergeTagOptions([...selectedValues, ...knownTags]),
    [selectedValues, knownTags]
  );

  const options = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) {
      return toOptions(defaultTags);
    }
    // Remote results can lag one debounce behind the input, so both lists are re-matched.
    const remoteTags = debouncedSearch ? searchedTags : [];
    const matches = mergeTagOptions([...knownTags, ...remoteTags])
      .map((tag) => ({ tag, rank: getMatchRank(tag.toLowerCase(), query) }))
      .filter(({ rank }) => rank !== NO_MATCH)
      .sort((a, b) => a.rank - b.rank)
      .slice(0, TAG_FILTER_SEARCH_LIMIT)
      .map(({ tag }) => tag);
    return toOptions(mergeTagOptions([...selectedValues, ...matches]));
  }, [search, debouncedSearch, defaultTags, knownTags, searchedTags, selectedValues]);

  const handleSelectionChange = useCallback(
    (values: string[]) => {
      onTagsChange(values.length > 0 ? values : undefined);
    },
    [onTagsChange]
  );

  const activeCount = selectedValues.length;

  return (
    <EuiPopover
      aria-label={i18n.TAG_FILTER_ARIA_LABEL}
      button={
        <EuiFilterButton
          iconType="chevronSingleDown"
          iconSide="right"
          onClick={() => setIsOpen(!isOpen)}
          isSelected={isOpen}
          hasActiveFilters={activeCount > 0}
          numFilters={defaultTags.length}
          numActiveFilters={activeCount > 0 ? activeCount : undefined}
          data-test-subj={`${dataTestSubj}-button`}
        >
          {i18n.TAG_FILTER_LABEL}
        </EuiFilterButton>
      }
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="downLeft"
      panelPaddingSize="none"
    >
      <InlineFilterPopover
        options={options}
        selectedValues={selectedValues}
        singleSelect={false}
        onSelectionChange={handleSelectionChange}
        searchable={true}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={i18n.TAG_FILTER_SEARCH_PLACEHOLDER}
        emptyMessage={i18n.TAG_FILTER_NO_MATCH}
        isLoading={isLoading}
        isSearching={Boolean(debouncedSearch) && isSearchLoading}
        notice={isIncomplete ? i18n.TAG_FILTER_INCOMPLETE : undefined}
        data-test-subj={`${dataTestSubj}-popover`}
      />
    </EuiPopover>
  );
}
