/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import React from 'react';
import { css } from '@emotion/react';
import { useEuiTheme, euiScrollBarStyles, EuiSpacer } from '@elastic/eui';
import {
  DocumentationMainContent,
  DocumentationNavigation,
  useDocumentationBrowser,
} from '../shared';
import type { LanguageDocumentationSections } from '../../types';

interface DocumentationInlineProps {
  loadSections: () => Promise<LanguageDocumentationSections>;
  height: number;
  searchInDescription?: boolean;
}

function DocumentationInline({
  loadSections,
  searchInDescription,
  height,
}: DocumentationInlineProps) {
  const theme = useEuiTheme();
  const scrollBarStyles = euiScrollBarStyles(theme);

  const {
    initialSection,
    filteredGroups,
    searchText,
    setSearchText,
    debouncedSearchText,
    selectedOption,
    onNavigationChange,
    scrollTargets,
  } = useDocumentationBrowser({ loadSections, searchInDescription, isVisible: true });

  return (
    <div
      css={css`
        padding: ${theme.euiTheme.size.base};
        max-height: ${height}px;
        overflow-y: auto;
        ${scrollBarStyles}
        background-color: ${theme.euiTheme.colors.backgroundBaseSubdued};
      `}
    >
      <DocumentationNavigation
        searchText={searchText}
        setSearchText={setSearchText}
        onNavigationChange={onNavigationChange}
        filteredGroups={filteredGroups}
        selectedOption={selectedOption}
      />
      <EuiSpacer size="s" />
      <DocumentationMainContent
        searchText={debouncedSearchText}
        scrollTargets={scrollTargets}
        filteredGroups={filteredGroups}
        initialSection={initialSection}
      />
    </div>
  );
}

export const LanguageDocumentationInline = React.memo(DocumentationInline);
