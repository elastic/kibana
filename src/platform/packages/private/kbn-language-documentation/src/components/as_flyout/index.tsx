/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import React from 'react';
import type { EuiFlyoutProps } from '@elastic/eui';
import {
  EuiFlyout,
  useEuiTheme,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiTitle,
  EuiSpacer,
} from '@elastic/eui';
import {
  DocumentationMainContent,
  DocumentationNavigation,
  useDocumentationBrowser,
} from '../shared';
import type { LanguageDocumentationSections } from '../../types';

interface DocumentationFlyoutProps {
  /** Loads the sections the first time the flyout opens. */
  loadSections: () => Promise<LanguageDocumentationSections>;
  title: string;
  isHelpMenuOpen: boolean;
  onHelpMenuVisibilityChange: (status: boolean) => void;
  searchInDescription?: boolean;
  linkToDocumentation?: string;
  /** Defaults to "View full documentation". */
  linkToDocumentationLabel?: string;
  /**
   * Flyout width. Defaults to a fixed pixel width. Pass a named size (e.g. `'s'`)
   * when this flyout is opened as a child of another flyout.
   */
  size?: EuiFlyoutProps['size'];
}

function DocumentationFlyout({
  loadSections,
  title,
  searchInDescription,
  linkToDocumentation,
  linkToDocumentationLabel,
  isHelpMenuOpen,
  onHelpMenuVisibilityChange,
  size,
}: DocumentationFlyoutProps) {
  const { euiTheme } = useEuiTheme();
  const DEFAULT_WIDTH = euiTheme.base * 34;

  const {
    initialSection,
    filteredGroups,
    searchText,
    setSearchText,
    debouncedSearchText,
    selectedOption,
    onNavigationChange,
    scrollTargets,
  } = useDocumentationBrowser({ loadSections, searchInDescription, isVisible: isHelpMenuOpen });

  return (
    <>
      {isHelpMenuOpen && (
        <EuiFlyout
          ownFocus
          onClose={() => onHelpMenuVisibilityChange(false)}
          aria-labelledby="esqlInlineDocumentationFlyout"
          data-test-subj="esqlInlineDocumentationFlyout"
          css={{ zIndex: 1 }}
          type="push"
          size={size ?? DEFAULT_WIDTH}
          paddingSize="m"
          className="esqlInlineDocumentationFlyout"
        >
          <EuiFlyoutHeader hasBorder>
            <EuiTitle size="s">
              <h3 id="esqlInlineDocumentationFlyout">{title}</h3>
            </EuiTitle>
            <EuiSpacer size="m" />
            <DocumentationNavigation
              searchText={searchText}
              setSearchText={setSearchText}
              onNavigationChange={onNavigationChange}
              filteredGroups={filteredGroups}
              linkToDocumentation={linkToDocumentation}
              linkToDocumentationLabel={linkToDocumentationLabel}
              selectedOption={selectedOption}
            />
          </EuiFlyoutHeader>
          <EuiFlyoutBody>
            <DocumentationMainContent
              searchText={debouncedSearchText}
              scrollTargets={scrollTargets}
              filteredGroups={filteredGroups}
              initialSection={initialSection}
            />
          </EuiFlyoutBody>
        </EuiFlyout>
      )}
    </>
  );
}

export const LanguageDocumentationFlyout = React.memo(DocumentationFlyout);
