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
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiPopoverTitle,
  useEuiTheme,
  type UseEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';

import { SelectableList } from '../blocks/selectable_list/selectable_list';
import type {
  SelectableListItem,
  SelectableListProps,
  SelectableListSearchConfig,
} from '../blocks/selectable_list/selectable_list';

import { Footer } from '../footer';
import type { ActionConfig, SpaceItem } from '../types';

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
  /**
   * Hides the title row (title and header action). Use when the parent renders them,
   * e.g. in the title of an `EuiContextMenu` panel. The search stays visible.
   */
  readonly hideTitle?: boolean;
  readonly onSelect: SelectableListProps['onSelect'];
}

export const mapSpaceToSelectableItem = (
  space: SpaceItem,
  activeId: string,
  allowSpaceSolutionVisibility: boolean
): SelectableListItem => ({
  id: space.id,
  label: space.name,
  checked: space.id === activeId,
  prepend: space.avatar?.('s') ?? <EuiAvatar type="space" name={space.name} size="s" />,
  append: allowSpaceSolutionVisibility ? space.badge : undefined,
  'data-test-subj': `space-${space.id}`,
});

const createSpacesListStyles = ({ euiTheme }: Pick<UseEuiTheme, 'euiTheme'>) => {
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
          <EuiFlexGroup direction="column" gutterSize="s">
            <EuiFlexItem>
              {(!hideTitle || searchNode) && (
                <EuiPopoverTitle css={styles.spacesListTitle}>
                  <EuiFlexGroup direction="column" gutterSize="none">
                    {!hideTitle && (
                      <EuiFlexItem>
                        <EuiFlexGroup
                          alignItems="center"
                          justifyContent="spaceBetween"
                          gutterSize="s"
                          responsive={false}
                        >
                          <EuiFlexItem grow={false} css={styles.spacesListTitlePaddingLeft}>
                            {title}
                          </EuiFlexItem>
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
                      </EuiFlexItem>
                    )}
                    {searchNode && <EuiFlexItem>{searchNode}</EuiFlexItem>}
                  </EuiFlexGroup>
                </EuiPopoverTitle>
              )}
            </EuiFlexItem>
            <EuiFlexItem>{list}</EuiFlexItem>
          </EuiFlexGroup>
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
