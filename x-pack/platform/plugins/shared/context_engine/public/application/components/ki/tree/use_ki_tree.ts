/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_KI_PAGE_SIZE, MAX_KI_PAGE_SIZE } from '../../../../../common/constants';
import {
  ENTITY_TYPE_PREFIX,
  FACT_TYPE_PREFIX,
  dreamingTypesOf,
} from '../../../../../common/dreaming';
import type { GetAiIndexResponse } from '../../../../../common/http_api/ai_indices';
import type { KiListItem } from '../../../../../common/http_api/knowledge_indicators';
import { DEFAULT_KI_LIST_SORT, type KiListSort } from '../../../../../common/ki_list_sort';
import { useAiIndexDreaming } from '../../../hooks/use_ai_index_dreaming';
import { useKi } from '../../../hooks/use_ki';
import { useKiTypeCounts } from '../../../hooks/use_ki_type_counts';
import { useListKiByType } from '../../../hooks/use_list_ki_by_type';
import { useMemoryEnabled } from '../../../hooks/use_memory_enabled';
import { useSelectedKi, type SelectedKi } from '../../../hooks/use_selected_ki';
import {
  DEFAULT_STATUS_FILTER,
  getStatusesForFilter,
  type ListKiStatusFilterValue,
} from '../list/list_ki_helpers';
import {
  buildKiTypeGroups,
  getKiTreeType,
  getKiTypeGroupId,
  type KiTypeGroupId,
} from '../shared/ki_type_groups';

/** Documents a type shows when it opens: few, so the tree stays a map of the whole index. */
export const KI_TREE_FIRST_PAGE_SIZE = 10;
/** How many more documents each "Show more" row loads. */
export const KI_TREE_PAGE_SIZE = DEFAULT_KI_PAGE_SIZE;

export interface KiTreeTypeNode {
  type: string;
  label: string;
  /** Documents of this type that match the filters, loaded or not. */
  count: number;
  isExpanded: boolean;
  /** Undefined until the first page arrives. */
  docs: KiListItem[] | undefined;
  /** The first page is loading. */
  isLoading: boolean;
  /** A next page is loading; the loaded rows stay. */
  isLoadingMore: boolean;
  /** The last request failed. "Show more" then asks again. */
  isError: boolean;
  /** How many documents the next "Show more" adds. 0 when there is no next page. */
  nextPageCount: number;
  /** Every page the list API allows is loaded and more documents exist. */
  isCapReached: boolean;
}

export interface KiTreeGroupNode {
  id: KiTypeGroupId;
  label: string;
  description: string;
  /** Documents in all of the group's types that match the filters. */
  count: number;
  isExpanded: boolean;
  types: KiTreeTypeNode[];
}

const EMPTY_SIZES: Record<string, number> = {};
const NO_TYPES: ReadonlySet<string> = new Set();
/** The expansion of the tree while no search runs. */
const BROWSE_EXPANSION_KEY = 'browse';

interface TypeExpansion {
  /** Which tree state the set belongs to: browsing, or one search answer. */
  key: string;
  types: ReadonlySet<string>;
}

/** Reads a record entry by a KI type. Types are free text, such as `constructor`. */
const getOwnValue = <T>(record: Record<string, T>, key: string): T | undefined =>
  Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;

const toggleInSet = <T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> => {
  const next = new Set(set);
  if (next.has(value)) {
    next.delete(value);
  } else {
    next.add(value);
  }
  return next;
};

const getNextPageCount = (count: number, loaded: number): number =>
  Math.max(0, Math.min(KI_TREE_PAGE_SIZE, count - loaded, MAX_KI_PAGE_SIZE - loaded));

const isSameKi = (ki: KiListItem, { kiId, index }: SelectedKi): boolean =>
  ki.id === kiId && (index.length === 0 || ki.index === index);

/**
 * State and data of the Knowledge documents tree: every type with its count up front, the
 * documents of a type when it opens.
 */
export const useKiTree = ({ id: aiIndexId }: GetAiIndexResponse) => {
  const [statusFilter, setStatusFilter] = useState<ListKiStatusFilterValue>(DEFAULT_STATUS_FILTER);
  const [sort, setSort] = useState<KiListSort>(DEFAULT_KI_LIST_SORT);
  // What the search box shows, updated on every keystroke.
  const [searchText, setSearchText] = useState('');
  // The last search that was sent; only changes when the search is submitted.
  const [submittedQuery, setSubmittedQuery] = useState('');
  // Documents loaded per type, past the first page. Reset when the filters or the sort change.
  const [pageSizes, setPageSizes] = useState<Record<string, number>>(EMPTY_SIZES);
  // Groups start open, so the closed ones are kept.
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<KiTypeGroupId>>(new Set());

  const query = submittedQuery.length > 0 ? submittedQuery : undefined;
  const isSearching = query !== undefined;
  const status = useMemo(() => getStatusesForFilter(statusFilter), [statusFilter]);

  const onStatusFilterChange = (value: ListKiStatusFilterValue) => {
    setStatusFilter(value);
  };

  // Sort is not a filter: "Clear filters" keeps it.
  const onSortChange = (value: KiListSort) => {
    setSort(value);
    setPageSizes(EMPTY_SIZES);
  };

  const submitSearch = useCallback(
    (value: string) => {
      const trimmed = value.trim();
      if (trimmed === submittedQuery) {
        return;
      }
      setSubmittedQuery(trimmed);
    },
    [submittedQuery]
  );

  const hasActiveFilters = statusFilter !== DEFAULT_STATUS_FILTER || isSearching;

  const clearFilters = () => {
    setStatusFilter(DEFAULT_STATUS_FILTER);
    setSearchText('');
    setSubmittedQuery('');
  };

  // Every type with its count, in one request. The previous counts stay while new filters load.
  const typeCounts = useKiTypeCounts({ aiIndexId, status, query, keepPreviousData: true });

  // The dreaming config only orders the types. Which groups show comes from the documents: an AI
  // index that does not learn entities has no entity documents, so it has no Entities group.
  const isMemoryEnabled = useMemoryEnabled();
  const dreaming = useAiIndexDreaming(aiIndexId, { enabled: isMemoryEnabled === true, retry: 1 });
  const dreamingTypes = useMemo(
    () => (dreaming.dreaming ? dreamingTypesOf(dreaming.dreaming) : undefined),
    [dreaming.dreaming]
  );
  const typeOrder = useMemo(
    () =>
      dreamingTypes
        ? [
            ...dreamingTypes.entities.map(({ type }) => `${ENTITY_TYPE_PREFIX}${type}`),
            ...dreamingTypes.facts.map(({ type }) => `${FACT_TYPE_PREFIX}${type}`),
          ]
        : [],
    [dreamingTypes]
  );

  const groups = useMemo(
    () =>
      buildKiTypeGroups({
        typeCounts: typeCounts.data?.types ?? [],
        typeOrder,
        untypedCount: typeCounts.data?.untyped ?? 0,
      }),
    [typeCounts.data?.types, typeCounts.data?.untyped, typeOrder]
  );
  const shownTypes = useMemo(
    () => groups.flatMap(({ types }) => types.map(({ type }) => type)),
    [groups]
  );
  const total = useMemo(() => groups.reduce((sum, { count }) => sum + count, 0), [groups]);

  const { selectedKi, selectKi } = useSelectedKi();
  // The open document's type: it opens in the tree, and shares the viewer's request.
  const { ki: selectedDocument } = useKi({
    aiIndexId,
    kiId: selectedKi?.kiId ?? '',
    index: selectedKi?.index ?? '',
    enabled: selectedKi !== undefined,
  });
  const selectedType = selectedDocument ? getKiTreeType(selectedDocument.document.type) : undefined;

  const isTypeCountsFresh =
    !typeCounts.isLoading && !typeCounts.isPreviousData && !typeCounts.isError;

  // The filters the open types load their documents with. While new counts load, the tree still
  // shows the previous types, so they keep the previous filters (and their cached rows) instead of
  // asking again with filters whose types aren't known yet. Documents load once the counts land.
  const filtersKey = `${query ?? ''}|${status.join(',')}`;
  const [docFilters, setDocFilters] = useState({ key: filtersKey, query, status });
  if (isTypeCountsFresh && docFilters.key !== filtersKey) {
    setDocFilters({ key: filtersKey, query, status });
    setPageSizes(EMPTY_SIZES);
  }

  // Which types are open. Browsing starts with every type closed but the open document's. A new
  // search answer opens every type that matches; clearing the search goes back to browsing.
  const [expansion, setExpansion] = useState<TypeExpansion>({
    key: BROWSE_EXPANSION_KEY,
    types: NO_TYPES,
  });
  const expansionKey = !isSearching
    ? BROWSE_EXPANSION_KEY
    : isTypeCountsFresh
      ? `search:${query}|${status.join(',')}`
      : expansion.key;
  if (expansion.key !== expansionKey) {
    if (isSearching) {
      // Every matching type opens, so their groups open too.
      setCollapsedGroups(new Set());
    }
    setExpansion({
      key: expansionKey,
      types: isSearching
        ? new Set(shownTypes)
        : new Set(selectedType !== undefined ? [selectedType] : []),
    });
  }

  // A deep link or a selection opens the document's type and group, once per document, so the
  // user can still close them afterwards.
  const selectionKey = selectedKi ? `${selectedKi.index}:${selectedKi.kiId}` : '';
  const revealedSelectionRef = useRef('');
  useEffect(() => {
    if (selectedType === undefined || revealedSelectionRef.current === selectionKey) {
      return;
    }
    revealedSelectionRef.current = selectionKey;
    setExpansion((current) =>
      current.types.has(selectedType)
        ? current
        : { ...current, types: new Set([...current.types, selectedType]) }
    );
    const groupId = getKiTypeGroupId(selectedType);
    if (groupId !== undefined) {
      setCollapsedGroups((current) => {
        if (!current.has(groupId)) {
          return current;
        }
        const next = new Set(current);
        next.delete(groupId);
        return next;
      });
    }
  }, [selectedType, selectionKey]);

  const toggleGroup = useCallback((groupId: KiTypeGroupId) => {
    setCollapsedGroups((current) => toggleInSet(current, groupId));
  }, []);

  const toggleType = useCallback((type: string) => {
    setExpansion((current) => ({ ...current, types: toggleInSet(current.types, type) }));
  }, []);

  // Documents load only for the open types the tree shows.
  const sizesByType = useMemo(() => {
    // No prototype: a type is free text and may be `__proto__`.
    const sizes: Record<string, number> = Object.create(null);
    groups.forEach(({ id, types }) => {
      if (collapsedGroups.has(id)) {
        return;
      }
      types.forEach(({ type }) => {
        if (expansion.types.has(type)) {
          sizes[type] = getOwnValue(pageSizes, type) ?? KI_TREE_FIRST_PAGE_SIZE;
        }
      });
    });
    return sizes;
  }, [collapsedGroups, expansion.types, groups, pageSizes]);
  const docsByType = useListKiByType({
    aiIndexId,
    sizesByType,
    query: docFilters.query,
    status: docFilters.status,
    sort,
  });

  // On load with nothing open, the first type of the first group opens and its first document
  // (the latest, in the default sort) opens in the viewer. Once per visit: after that the user's
  // choices stand, and a deep link or a search skips it.
  const [autoSelect, setAutoSelect] = useState<'pending' | 'opening' | 'done'>(() =>
    selectedKi !== undefined ? 'done' : 'pending'
  );
  const firstType = groups[0]?.types[0]?.type;
  const isFirstTypeOpen = firstType !== undefined && expansion.types.has(firstType);
  const firstTypeDocs = firstType !== undefined ? getOwnValue(docsByType, firstType) : undefined;
  const isOrderKnown = !dreaming.isLoading;
  useEffect(() => {
    if (autoSelect === 'done') {
      return;
    }
    if (selectedKi !== undefined || isSearching) {
      setAutoSelect('done');
      return;
    }
    if (autoSelect === 'pending') {
      if (!isTypeCountsFresh || !isOrderKnown) {
        return;
      }
      if (firstType === undefined) {
        setAutoSelect('done');
        return;
      }
      setExpansion((current) =>
        current.types.has(firstType)
          ? current
          : { ...current, types: new Set([...current.types, firstType]) }
      );
      setAutoSelect('opening');
      return;
    }
    // Closed again before its documents came, or they failed: leave the viewer empty.
    if (!isFirstTypeOpen || firstTypeDocs?.isError) {
      setAutoSelect('done');
      return;
    }
    if (firstTypeDocs?.kis === undefined) {
      return;
    }
    const [firstDoc] = firstTypeDocs.kis;
    if (firstDoc !== undefined) {
      selectKi(firstDoc, { replace: true });
    }
    setAutoSelect('done');
  }, [
    autoSelect,
    firstType,
    firstTypeDocs,
    isFirstTypeOpen,
    isOrderKnown,
    isSearching,
    isTypeCountsFresh,
    selectKi,
    selectedKi,
  ]);

  const tree = useMemo(
    (): KiTreeGroupNode[] =>
      groups.map(({ id, label, description, count: groupCount, types }) => ({
        id,
        label,
        description,
        count: groupCount,
        isExpanded: !collapsedGroups.has(id),
        types: types.map(({ type, label: typeLabel, count }) => {
          const result = getOwnValue(docsByType, type);
          const docs = result?.kis;
          const loaded = docs?.length ?? 0;
          const hasMore = loaded < count;
          return {
            type,
            label: typeLabel,
            count,
            isExpanded: expansion.types.has(type),
            docs,
            isLoading: docs === undefined && (result?.isFetching ?? false),
            isLoadingMore: docs !== undefined && (result?.isFetching ?? false),
            isError: result?.isError ?? false,
            nextPageCount: docs === undefined ? 0 : getNextPageCount(count, loaded),
            isCapReached: docs !== undefined && hasMore && loaded >= MAX_KI_PAGE_SIZE,
          };
        }),
      })),
    [collapsedGroups, docsByType, expansion.types, groups]
  );

  const showMore = useCallback(
    (type: string) => {
      const result = getOwnValue(docsByType, type);
      // After a failure the next size would be the same request, so it is sent again.
      if (result?.isError) {
        result.retry();
        return;
      }
      const loaded = result?.kis?.length ?? 0;
      setPageSizes((current) => ({
        ...current,
        [type]: Math.min(loaded + KI_TREE_PAGE_SIZE, MAX_KI_PAGE_SIZE),
      }));
    },
    [docsByType]
  );

  // Old links may miss the backing index. Take it from a loaded row when the document is there.
  const resolvedSelectedKi = useMemo((): SelectedKi | undefined => {
    if (!selectedKi || selectedKi.index.length > 0) {
      return selectedKi;
    }
    const loadedKi = Object.values(docsByType)
      .flatMap((result) => result?.kis ?? [])
      .find((ki) => isSameKi(ki, selectedKi));
    return loadedKi ? { kiId: selectedKi.kiId, index: loadedKi.index } : selectedKi;
  }, [docsByType, selectedKi]);

  return {
    aiIndexId,
    total,
    tree,
    toggleGroup,
    toggleType,
    showMore,
    statusFilter,
    onStatusFilterChange,
    sort,
    onSortChange,
    searchText,
    submittedQuery,
    onSearchTextChange: setSearchText,
    onSearchSubmit: submitSearch,
    hasActiveFilters,
    clearFilters,
    selectedKi: resolvedSelectedKi,
    selectKi,
    /** The first document is being opened on load; the viewer shows a placeholder meanwhile. */
    isAutoSelecting: autoSelect !== 'done',
    isTruncated: typeCounts.data?.truncated ?? false,
    isLoading: typeCounts.isLoading || dreaming.isLoading,
    // The types and counts are refetching (a filter or search change). An open type loading its
    // documents shows its own spinner, so it doesn't count here.
    isFetching: typeCounts.isFetching,
    error: typeCounts.error ?? undefined,
  };
};
