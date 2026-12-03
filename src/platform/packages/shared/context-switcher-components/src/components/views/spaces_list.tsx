/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo } from 'react';
import type { ReactElement } from 'react';
import {
  EuiAvatar,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiPopoverTitle,
  EuiSpacer,
  EuiToolTip,
  useEuiTheme,
  type UseEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';

import { i18n } from '@kbn/i18n';
import { SelectableList } from '../blocks/selectable_list/selectable_list';
import type {
  SelectableListItem,
  SelectableListProps,
  SelectableListSearchConfig,
} from '../blocks/selectable_list/selectable_list';

import { Footer } from '../footer';
import type { ActionConfig, SpaceItem } from '../types';

const BACK_BUTTON_ARIA_LABEL = i18n.translate(
  'contextSwitcherComponents.spacesListView.backButtonAriaLabel',
  {
    defaultMessage: 'Back',
  }
);
export interface SpacesListViewProps {
  readonly id: string;
  readonly title: string;
  readonly headerAction?: ActionConfig;
  readonly items: ReadonlyArray<SelectableListItem>;
  readonly search?: SelectableListSearchConfig;
  readonly isLoading?: boolean;
  readonly loadingMessage?: string;
  readonly noMatchesMessage?: ReactElement;
  readonly footerAction?: ActionConfig;
  readonly onBack?: () => void;
  /**
   * Hides the title row (title + back button). Use when the title is rendered by a parent,
   * e.g. as the title of an `EuiContextMenu` panel. The header action and search stay visible.
   */
  readonly hideTitle?: boolean;
  readonly onSelect: SelectableListProps['onSelect'];
}

export const mapSpaceToSelectableItem = (space: SpaceItem, activeId: string): SelectableListItem => ({
  id: space.id,
  label: space.name,
  checked: space.id === activeId,
  prepend: space.avatar?.('s') ?? <EuiAvatar type="space" name={space.name} size="s" />,
  append: space.badge,
  'data-test-subj': `space-${space.id}`,
});

const createSpacesListStyles = ({ euiTheme}: Pick<UseEuiTheme, 'euiTheme'>) => {
  return {
    spacesListTitle: css`
      border-bottom: 0;
      padding-bottom: 0;
    `,
    spacesListTitlePaddingLeft: css`
      padding-left: ${euiTheme.size.xs};
    `,
  };
};

/**
 * The list view for the spaces that contains the title, the selectable list and the footer action.
 */
export const SpacesListView = ({
  id,
  title,
  onBack,
  headerAction,
  items,
  onSelect,
  search,
  isLoading,
  loadingMessage,
  noMatchesMessage,
  footerAction,
  hideTitle = false,
}: SpacesListViewProps) => {
  const { euiTheme } = useEuiTheme();
  const styles = useMemo(() => createSpacesListStyles({ euiTheme }), [euiTheme]);

  return (
    <>
      <SelectableList
        id={id}
        items={items}
        isLoading={isLoading}
        loadingMessage={loadingMessage}
        noMatchesMessage={noMatchesMessage}
        search={search}
        onSelect={onSelect}
      >
        {({ list, search: searchNode }) => (
          <>
            {(!hideTitle || headerAction || searchNode) && (
              <EuiPopoverTitle css={styles.spacesListTitle}>
                {(!hideTitle || headerAction) && (
                  <EuiFlexGroup
                    alignItems="center"
                    justifyContent={hideTitle ? 'flexEnd' : 'spaceBetween'}
                    gutterSize="s"
                    responsive={false}
                  >
                    {!hideTitle && (
                      <EuiFlexItem grow={false}>
                        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                          {onBack && (
                            <EuiFlexItem grow={false}>
                              <EuiToolTip content={BACK_BUTTON_ARIA_LABEL} disableScreenReaderOutput>
                                <EuiButtonIcon
                                  iconType="chevronSingleLeft"
                                  aria-label={BACK_BUTTON_ARIA_LABEL}
                                  color="text"
                                  display="empty"
                                  size="s"
                                  onClick={onBack}
                                  data-test-subj="contextSwitcherSpacesBackButton"
                                />
                              </EuiToolTip>
                            </EuiFlexItem>
                          )}
                          <EuiFlexItem
                            grow={false}
                            css={!onBack ? styles.spacesListTitlePaddingLeft : undefined}
                          >
                            {title}
                          </EuiFlexItem>
                        </EuiFlexGroup>
                      </EuiFlexItem>
                    )}
                    {headerAction && (
                      <EuiFlexItem grow={false}>
                        <EuiButtonEmpty
                          size="s"
                          onClick={headerAction.onClick}
                          data-test-subj={headerAction['data-test-subj']}
                          isDisabled={headerAction.disabled}
                          target={headerAction.external ? '_blank' : undefined}
                        >
                          {headerAction.label}
                        </EuiButtonEmpty>
                      </EuiFlexItem>
                    )}
                  </EuiFlexGroup>
                )}

                {searchNode && (
                  <>
                    {!hideTitle && <EuiSpacer size="s" />}
                    {searchNode}
                  </>
                )}
              </EuiPopoverTitle>
            )}
            {list}
          </>
        )}
      </SelectableList>

      {footerAction && (
        <>
          <EuiHorizontalRule margin="xs" />
          <Footer action={footerAction} />
        </>
      )}
    </>
  );
};
