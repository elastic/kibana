/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import React, { useMemo } from 'react';
import { css } from '@emotion/react';
import type { EuiComboBoxOptionOption } from '@elastic/eui';
import {
  EuiFlexItem,
  EuiFlexGroup,
  EuiFormRow,
  EuiLink,
  EuiText,
  useEuiTheme,
  EuiFieldSearch,
  EuiComboBox,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { DocumentationGroup } from '../../types';
import { documentationLinkLabel } from './labels';
import { getItemScrollTargetKey } from './scroll_target_key';

/** An option whose `value` is the key of the section it scrolls to. */
export type DocumentationNavigationOption = EuiComboBoxOptionOption<string>;

interface DocumentationNavProps {
  searchText: string;
  setSearchText: (text: string) => void;
  onNavigationChange: (selectedOptions: DocumentationNavigationOption[]) => void;
  filteredGroups: DocumentationGroup[];
  linkToDocumentation?: string;
  linkToDocumentationLabel?: string;
  selectedOption?: DocumentationNavigationOption;
}

function DocumentationNav({
  searchText,
  setSearchText,
  onNavigationChange,
  filteredGroups,
  linkToDocumentation,
  linkToDocumentationLabel = documentationLinkLabel,
  selectedOption,
}: DocumentationNavProps) {
  const { euiTheme } = useEuiTheme();

  // A group without items is listed as an option, so it can still be selected to scroll to it.
  const options = useMemo<DocumentationNavigationOption[]>(
    () =>
      filteredGroups.map(({ label, items }) =>
        items.length
          ? {
              label,
              options: items.map((item) => {
                const key = getItemScrollTargetKey(label, item.label);
                return { label: item.label, key, value: key };
              }),
            }
          : { label, value: label }
      ),
    [filteredGroups]
  );

  return (
    <>
      <EuiFlexGroup gutterSize="none" responsive={false} direction="column">
        <EuiFlexItem grow={true}>
          <EuiFormRow
            fullWidth
            label={i18n.translate('languageDocumentation.esqlDocsLabel', {
              defaultMessage: 'Select or search topics',
            })}
            labelAppend={
              linkToDocumentation && (
                <EuiText size="xs">
                  <EuiLink
                    external
                    href={linkToDocumentation}
                    target="_blank"
                    data-test-subj="language-documentation-navigation-link"
                  >
                    {linkToDocumentationLabel}
                  </EuiLink>
                </EuiText>
              )
            }
          >
            <EuiComboBox
              aria-label={i18n.translate('languageDocumentation.navigationAriaLabel', {
                defaultMessage: 'Navigate through the documentation',
              })}
              placeholder={i18n.translate('languageDocumentation.navigationPlaceholder', {
                defaultMessage: 'Commands and functions',
              })}
              data-test-subj="language-documentation-navigation-dropdown"
              options={options}
              selectedOptions={selectedOption ? [selectedOption] : []}
              singleSelection={{ asPlainText: true }}
              onChange={onNavigationChange}
              compressed
              fullWidth
            />
          </EuiFormRow>
        </EuiFlexItem>
        <EuiFlexItem
          grow={false}
          css={css`
            padding: ${euiTheme.size.s} 0;
          `}
        >
          <EuiFieldSearch
            value={searchText}
            onChange={(e) => {
              setSearchText(e.target.value);
            }}
            data-test-subj="language-documentation-navigation-search"
            placeholder={i18n.translate('languageDocumentation.searchPlaceholder', {
              defaultMessage: 'Search',
            })}
            fullWidth
            compressed
          />
        </EuiFlexItem>
      </EuiFlexGroup>
    </>
  );
}

export const DocumentationNavigation = React.memo(DocumentationNav);
