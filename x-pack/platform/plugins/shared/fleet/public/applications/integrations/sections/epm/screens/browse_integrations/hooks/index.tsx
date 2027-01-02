/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';

import { useAvailablePackages } from '../../home/hooks/use_available_packages';

import { useUrlFilters } from './url_filters';
import { useUrlCategories, useUrlDefaultCategories, useSetUrlCategory } from './url_categories';
import { useFilteredIntegrationCards } from './use_filtered_integration_cards';

export function useBrowseIntegrationHook({
  prereleaseIntegrationsEnabled,
}: {
  prereleaseIntegrationsEnabled: boolean;
}) {
  const { category: urlCategory, subCategory: selectedSubCategory } = useUrlCategories();
  const urlDefaultCategories = useUrlDefaultCategories();
  const setUrlCategory = useSetUrlCategory();

  // Priority: path-based single category (sidebar click) > URL query params (multi-default).
  // Config defaults are written to the URL once on first load (in BrowseIntegrationsPage) and
  // are not re-applied here so that navigating to "All categories" or clicking X clears them.
  const effectiveCategories = useMemo<string[]>(() => {
    if (urlCategory) return [urlCategory];
    return urlDefaultCategories;
  }, [urlCategory, urlDefaultCategories]);

  // Single string used for subcategory lookup; first of effective categories, or empty for "All".
  const selectedCategory = effectiveCategories[0] || '';
  const {
    initialSelectedCategory,
    allCategories: unfilteredCategories,
    isLoading,
    isLoadingCategories,
    isLoadingAllPackages,
    isLoadingAppendCustomIntegrations,
    eprPackageLoadingError,
    eprCategoryLoadingError,
    allCards,
  } = useAvailablePackages({ prereleaseIntegrationsEnabled, enableCollectionGrouping: true });

  const urlFilters = useUrlFilters();

  const { filteredCards, allCategories, mainCategories, availableSubCategories } =
    useFilteredIntegrationCards({
      allCards,
      allCategories: unfilteredCategories,
      isLoading: !!isLoading,
      filters: urlFilters,
      categories: effectiveCategories,
      subCategory: selectedSubCategory,
    });

  const onCategoryChange = useCallback(
    ({ id }: { id: string }) => {
      setUrlCategory({ category: id });
    },
    [setUrlCategory]
  );

  const onSortChange = useCallback((sortKey: string) => {}, []);

  return {
    initialSelectedCategory,
    selectedCategory,
    selectedCategories: effectiveCategories,
    allCategories,
    mainCategories,
    isLoading,
    isLoadingCategories,
    isLoadingAllPackages,
    isLoadingAppendCustomIntegrations,
    eprPackageLoadingError,
    eprCategoryLoadingError,
    filteredCards,
    allCards,
    availableSubCategories,
    onCategoryChange,
    onSortChange,
  };
}
