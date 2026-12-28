/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useDebounce from 'react-use/lib/useDebounce';
import { getFilteredGroups } from '../../utils/get_filtered_groups';
import type { LanguageDocumentationSections } from '../../types';
import type { DocumentationNavigationOption } from './documentation_navigation';

export const SEARCH_DEBOUNCE_TIME = 250;

interface UseDocumentationBrowserParams {
  loadSections: () => Promise<LanguageDocumentationSections>;
  searchInDescription?: boolean;
  /** The sections are loaded the first time this is true. */
  isVisible: boolean;
}

/** Loads the sections, and owns the search and the navigation of the flyout and inline docs. */
export const useDocumentationBrowser = ({
  loadSections,
  searchInDescription,
  isVisible,
}: UseDocumentationBrowserParams) => {
  const [sections, setSections] = useState<LanguageDocumentationSections>();
  const [selectedOption, setSelectedOption] = useState<DocumentationNavigationOption>();
  const [searchText, setSearchText] = useState('');
  const [debouncedSearchText, setDebouncedSearchText] = useState('');
  const scrollTargets = useRef<Record<string, HTMLElement>>({});
  const isLoadingSectionsRef = useRef(false);

  useDebounce(
    () => {
      setDebouncedSearchText(searchText);
    },
    SEARCH_DEBOUNCE_TIME,
    [searchText]
  );

  // A load that started is kept even if the loader changes or the docs are hidden meanwhile,
  // so a parent that re-renders with a new loader function cannot keep restarting it.
  useEffect(() => {
    if (!isVisible || sections || isLoadingSectionsRef.current) {
      return;
    }
    isLoadingSectionsRef.current = true;
    loadSections()
      .then(setSections)
      .finally(() => {
        isLoadingSectionsRef.current = false;
      });
  }, [isVisible, loadSections, sections]);

  // The introduction group is shown through `initialSection`, so it is not listed.
  const filteredGroups = useMemo(
    () =>
      getFilteredGroups(debouncedSearchText, searchInDescription, sections?.groups.slice(1) ?? []),
    [sections, debouncedSearchText, searchInDescription]
  );

  const onNavigationChange = useCallback((selectedOptions: DocumentationNavigationOption[]) => {
    const [option] = selectedOptions;
    setSelectedOption(option);
    if (option?.value) {
      scrollTargets.current[option.value]?.scrollIntoView();
    }
  }, []);

  return {
    initialSection: sections?.initialSection,
    filteredGroups,
    searchText,
    setSearchText,
    debouncedSearchText,
    selectedOption,
    onNavigationChange,
    scrollTargets,
  };
};
