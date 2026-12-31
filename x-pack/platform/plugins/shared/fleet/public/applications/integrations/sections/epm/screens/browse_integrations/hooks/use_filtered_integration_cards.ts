/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';

import { searchIdField, useLocalSearch } from '../../../../../hooks';

import type { IntegrationCardItem } from '../../home';
import type { CategoryFacet } from '../../home/category_facets';
import { withSearchMemberMatch } from '../../home/search_member_match';

import { STATUS_DEPRECATED } from '../types';
import type { BrowseIntegrationsFilter } from '../types';

/**
 * Applies a filter predicate to cards, also filtering the `groupMembers` of collection cards so
 * badge counts and collection variants reflect the active filter state. Collections that drop
 * below 2 matching members degrade to individual tiles (matching ungrouped semantics).
 * `singletonFilter` is an optional guard applied before promoting a singleton member to a
 * top-level tile, so implicit visibility rules (deprecated, content) that ran before this filter
 * step are still enforced on promoted cards.
 */
export const applyCardFilter = (
  cards: IntegrationCardItem[],
  predicate: (card: IntegrationCardItem) => boolean,
  singletonFilter?: (member: IntegrationCardItem) => boolean
): IntegrationCardItem[] => {
  const result: IntegrationCardItem[] = [];
  for (const card of cards) {
    if (!card.isCollectionCard) {
      if (predicate(card)) result.push(card);
      continue;
    }
    const filteredMembers = (card.groupMembers ?? []).filter(predicate);
    if (filteredMembers.length === 0) continue;
    if (filteredMembers.length === 1) {
      if (!singletonFilter || singletonFilter(filteredMembers[0])) {
        result.push(filteredMembers[0]);
      }
      continue;
    }
    // Recompute categories and searchableContent from surviving members so sidebar
    // counts and downstream search indexes only reflect the active variants.
    const filteredCategories = [...new Set(filteredMembers.flatMap((m) => m.categories))];
    const filteredSearchableContent = filteredMembers
      .flatMap((m) => [m.name, m.title, m.description ?? ''])
      .join(' ');
    result.push({
      ...card,
      groupMembers: filteredMembers,
      categories: filteredCategories,
      searchableContent: filteredSearchableContent,
    });
  }
  return result;
};

// Looser than useLocalSearch: splits "nginx-otel" into "nginx" and "otel" and matches each
// anywhere in the text, while useLocalSearch keeps it as one word and matches word starts.
const createSearchMatcher = (searchTerm: string) => {
  const tokens = searchTerm
    .trim()
    .toLowerCase()
    .split(/[\s-]+/);
  return (card: IntegrationCardItem): boolean => {
    const fields = [card.searchableContent ?? '', card.title, card.name, card.description ?? '']
      .join(' ')
      .toLowerCase();
    return tokens.every((token) => fields.includes(token));
  };
};

const sortCards = (
  cards: IntegrationCardItem[],
  sortKey: BrowseIntegrationsFilter['sort']
): IntegrationCardItem[] => {
  if (sortKey === 'a-z') {
    return [...cards].sort((a, b) => a.title.localeCompare(b.title));
  }
  if (sortKey === 'z-a') {
    return [...cards].sort((a, b) => b.title.localeCompare(a.title));
  }
  // TODO implement recent-old and old-recent sorting when we have a date field
  return cards;
};

export interface FilteredIntegrationCardsParams {
  allCards: IntegrationCardItem[];
  allCategories: CategoryFacet[];
  isLoading: boolean;
  filters: BrowseIntegrationsFilter;
  /** Cards must be in all of these categories. Empty for all categories. */
  categories: readonly string[];
  /** Takes precedence over `categories` when set. */
  subCategory?: string;
}

export interface FilteredIntegrationCards {
  /** The cards matching every filter, noting which bundled service a search matched. */
  filteredCards: IntegrationCardItem[];
  /** Every category, counting the cards that match the filters other than the category. */
  allCategories: CategoryFacet[];
  /** The top-level categories of `allCategories`. */
  mainCategories: CategoryFacet[];
  /** The subcategories of the selected categories. */
  availableSubCategories: CategoryFacet[];
}

/**
 * Filters the catalogue cards by search, status, setup method, signal and category, and counts
 * the cards per category. The filter state comes from the caller, so it can live in the URL (the
 * browse page) or in a component (the Add integration modal).
 */
export const useFilteredIntegrationCards = ({
  allCards,
  allCategories,
  isLoading,
  filters,
  categories,
  subCategory,
}: FilteredIntegrationCardsParams): FilteredIntegrationCards => {
  const { q, sort, status, setupMethod, signal, showContent } = filters;

  const localSearch = useLocalSearch(allCards, isLoading);
  const searchTerm = q || undefined;
  const showDeprecated = status?.includes(STATUS_DEPRECATED) ?? false;

  // IDs of top-level allCards entries that match the current search term.
  // Computed once and shared by nonCategoryFilteredCards and filteredCards so both
  // can distinguish original-index matches from promoted singletons when revalidating.
  const searchResults = useMemo(
    () =>
      searchTerm
        ? ((localSearch?.search(searchTerm) as IntegrationCardItem[])?.map(
            (match) => match[searchIdField]
          ) ?? [])
        : [],
    [localSearch, searchTerm]
  );

  const sortedCards = useMemo(() => sortCards(allCards, sort), [allCards, sort]);

  // Implicit visibility predicate reapplied to singletons promoted by degradation —
  // deprecated/content members inside a collection must not reach the top-level grid
  // unless the user has explicitly enabled those filters.
  const implicitVisible = useMemo(
    () => (card: IntegrationCardItem) =>
      (showDeprecated || !('isDeprecated' in card && card.isDeprecated === true)) &&
      (showContent || card.type !== 'content'),
    [showDeprecated, showContent]
  );

  // Re-validates cards against the search term after member-level filtering.
  // The search index runs on allCards before applyCardFilter, so two cases need
  // a secondary check:
  //   1. Collection cards: a member removed by a filter may have been the only
  //      reason the collection matched. applyCardFilter rebuilds searchableContent
  //      from survivors; check updated content + the card's own indexed fields.
  //   2. Promoted singletons (isCollectionCard: false, id NOT in searchResults):
  //      the search found their parent collection via a removed member's text;
  //      the singleton itself must still match the query.
  // Original ungrouped cards (id IS in searchResults) are kept unconditionally.
  const revalidateSearch = useMemo(() => {
    if (!searchTerm) {
      return (cards: IntegrationCardItem[]) => cards;
    }
    const matchesSearch = createSearchMatcher(searchTerm);
    return (cards: IntegrationCardItem[]) =>
      cards.filter((card) => {
        if (card.isCollectionCard) return matchesSearch(card);
        if (searchResults.includes(card[searchIdField])) return true;
        return matchesSearch(card);
      });
  }, [searchTerm, searchResults]);

  // Cards filtered by non-category filters (search, status, setup method, signal).
  // Used to compute accurate category counts in the sidebar.
  const nonCategoryFilteredCards = useMemo(() => {
    let cards = searchTerm
      ? sortedCards.filter((item) => searchResults.includes(item[searchIdField]))
      : sortedCards;

    // Hide deprecated integrations by default; only show them when the user has explicitly
    // enabled the filter (status includes STATUS_DEPRECATED). Collection cards have
    // isDeprecated: false, so they always pass; we don't filter their members here because
    // variants within a collection are browsed deliberately.
    if (!showDeprecated) {
      cards = cards.filter((card) => !('isDeprecated' in card && card.isDeprecated === true));
    }

    // Apply setup method filters (union: show cards matching ANY selected method).
    // applyCardFilter ensures collection members are filtered too so badge/flyout reflect
    // only the members matching the active setup method.
    if (setupMethod && setupMethod.length > 0) {
      cards = applyCardFilter(
        cards,
        (card) =>
          setupMethod.some((method) => {
            switch (method) {
              case 'agentless':
                return card.supportsAgentless === true;
              case 'elastic_agent':
                return card.type === 'integration' || card.type === 'input';
              default:
                return false;
            }
          }),
        implicitVisible
      );
    }

    // Apply signal filters (union: show cards matching ANY selected signal).
    if (signal && signal.length > 0) {
      cards = applyCardFilter(
        cards,
        (card) => signal.some((s) => card.signalTypes?.includes(s)),
        implicitVisible
      );
    }

    // Hide content packs by default; only show when the user has explicitly enabled the filter.
    // Collection cards (type: undefined) pass this filter naturally; we don't filter their
    // members here because all collection variants should remain visible inside the flyout.
    if (!showContent) {
      cards = cards.filter((card) => card.type !== 'content');
    }

    return revalidateSearch(cards);
  }, [
    searchResults,
    searchTerm,
    sortedCards,
    showDeprecated,
    setupMethod,
    signal,
    showContent,
    implicitVisible,
    revalidateSearch,
  ]);

  // Apply category filter on top of non-category filters.
  // When multiple categories are active, show cards matching ALL of them
  // (AND logic / intersection). applyCardFilter ensures collection members are filtered
  // too so the badge count and flyout variants reflect the active category state.
  // Re-sort at the end because singleton degradation can change a card's title, shifting
  // its position relative to the pre-sort from sortedCards.
  const filteredCards = useMemo(() => {
    if (categories.length === 0 && !subCategory) {
      return sortCards(nonCategoryFilteredCards, sort);
    }
    const categoryFilteredCards = applyCardFilter(
      nonCategoryFilteredCards,
      (card) => {
        if (subCategory) return card.categories.includes(subCategory);
        return categories.every((category) => card.categories.includes(category));
      },
      implicitVisible
    );
    // Re-validate after category filtering: applyCardFilter can degrade a collection to
    // a singleton from a member that didn't match the search.
    return sortCards(revalidateSearch(categoryFilteredCards), sort);
  }, [nonCategoryFilteredCards, categories, subCategory, sort, implicitVisible, revalidateSearch]);

  // Recompute category counts based on non-category filtered cards so
  // sidebar counts reflect active filters (e.g. agentless, search, signal).
  // For collection cards, simulate singleton promotion: if only one member matches
  // the category and that member would be blocked by implicitVisible (e.g. deprecated),
  // don't count the collection — clicking the category would yield an empty grid.
  const filteredAllCategories = useMemo(
    () =>
      allCategories.map((category) => {
        if (category.id === '') {
          return { ...category, count: nonCategoryFilteredCards.length };
        }
        const count = nonCategoryFilteredCards.filter((card) => {
          if (!card.isCollectionCard) return card.categories.includes(category.id);
          const membersInCategory = (card.groupMembers ?? []).filter((member) =>
            member.categories.includes(category.id)
          );
          if (membersInCategory.length === 0) return false;
          if (membersInCategory.length >= 2) return true;
          return implicitVisible(membersInCategory[0]);
        }).length;
        return { ...category, count };
      }),
    [allCategories, nonCategoryFilteredCards, implicitVisible]
  );

  const mainCategories = useMemo(
    () => filteredAllCategories.filter((category) => category.parent_id === undefined),
    [filteredAllCategories]
  );

  const availableSubCategories = useMemo(
    () =>
      filteredAllCategories.filter(
        (category) => category.parent_id !== undefined && categories.includes(category.parent_id)
      ),
    [filteredAllCategories, categories]
  );

  // Tell the user which bundled service their search matched (e.g. AWS tile for "guardduty").
  const filteredCardsWithMemberMatch = useMemo(
    () =>
      searchTerm
        ? filteredCards.map((card) => withSearchMemberMatch(card, searchTerm))
        : filteredCards,
    [filteredCards, searchTerm]
  );

  return {
    filteredCards: filteredCardsWithMemberMatch,
    allCategories: filteredAllCategories,
    mainCategories,
    availableSubCategories,
  };
};
