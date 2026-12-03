/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  EuiAvatar,
  EuiButtonEmpty,
  EuiContextMenu,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiText,
  type EuiContextMenuPanelDescriptor,
  type EuiContextMenuPanelItemDescriptor,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React, { useCallback, useMemo } from 'react';
import { ContextRowLabel } from './blocks/context_row';
import { SEARCH_THRESHOLD } from './constants';
import { contextMenuStyles, ROOT_PANEL_CLASS, SPACES_PANEL_CLASS } from './context_menu.styles';
import { useContextSwitcherState } from './state';
import type {
  ActionConfig,
  ContextRowModel,
  ContextSwitcherSpacesConfig,
  LinksListItem,
} from './types';
import { isDeploymentType } from './utils';
import { SpacesListView, mapSpaceToSelectableItem } from './views/spaces_list';
import type { SpacesListViewProps } from './views/spaces_list';

const SPACES_TITLE = i18n.translate('contextSwitcherComponents.spacesTitle', {
  defaultMessage: 'My spaces',
});

const NO_SPACES_FOUND_MESSAGE = (
  <FormattedMessage
    id="contextSwitcherComponents.spacesList.noSpacesFound"
    defaultMessage="No spaces found"
  />
);

const ROOT_PANEL_ID = 'root';
const SPACES_PANEL_ID = 'spaces';

interface ContextSwitcherContextMenuProps {
  /** The row that opens the spaces panel. */
  readonly spacesRow: ContextRowModel;
  /** Links shown below the spaces row. */
  readonly footerLinks?: ReadonlyArray<LinksListItem>;
  /** Environment links (e.g. "Manage this project"). */
  readonly environmentLinks: ReadonlyArray<LinksListItem>;
  /** Environment footer links (e.g. "Create project"), separated from the environment links. */
  readonly environmentFooterLinks: ReadonlyArray<LinksListItem>;
  readonly spacesView: SpacesListViewProps;
}

const linkToMenuItem = (link: LinksListItem): EuiContextMenuPanelItemDescriptor => ({
  key: link.id,
  name: link.label,
  icon: link.iconType,
  href: link.href,
  onClick: link.onClick,
  external: link.external,
  target: link.external ? '_blank' : undefined,
  disabled: link.disabled,
  'data-test-subj': link['data-test-subj'],
});

/**
 * Two step popover content built on `EuiContextMenu`.
 * The root panel holds the spaces row, the footer links and the environment links, and opens
 * the spaces panel. `EuiContextMenu` owns the panel navigation, the transitions and the back
 * button (rendered from the panel's `title`).
 */
const ContextSwitcherContextMenu = ({
  spacesRow,
  footerLinks,
  environmentLinks,
  environmentFooterLinks,
  spacesView,
}: ContextSwitcherContextMenuProps) => {
  const panels = useMemo<EuiContextMenuPanelDescriptor[]>(() => {
    const rootItems: EuiContextMenuPanelItemDescriptor[] = [
      {
        key: spacesRow.id,
        name: <ContextRowLabel row={spacesRow} />,
        icon: spacesRow.prepend,
        panel: SPACES_PANEL_ID,
        disabled: spacesRow.disabled,
        'aria-label': spacesRow.ariaLabel,
        'data-test-subj': spacesRow['data-test-subj'],
      },
    ];

    if (footerLinks?.length) {
      rootItems.push({ key: 'footer-links-separator', isSeparator: true, margin: 'xs' });
      rootItems.push(...footerLinks.map(linkToMenuItem));
    }

    rootItems.push(...environmentLinks.map(linkToMenuItem));

    if (environmentFooterLinks.length) {
      rootItems.push({ key: 'environment-footer-separator', isSeparator: true, margin: 'xs' });
      rootItems.push(...environmentFooterLinks.map(linkToMenuItem));
    }

    // The header action lives in the panel title, next to the back button rendered by EuiContextMenu.
    const { headerAction, ...spacesListProps } = spacesView;

    return [
      {
        id: ROOT_PANEL_ID,
        className: ROOT_PANEL_CLASS,
        items: rootItems,
      },
      {
        id: SPACES_PANEL_ID,
        className: SPACES_PANEL_CLASS,
        title: (
          <EuiFlexGroup
            alignItems="center"
            justifyContent="spaceBetween"
            gutterSize="xs"
            responsive={false}
            component="span"
          >
            <EuiFlexItem grow={false}>
              <EuiText component="span">{spacesView.title}</EuiText>
            </EuiFlexItem>
            {headerAction && (
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="s"
                  flush="right"
                  onClick={headerAction.onClick}
                  data-test-subj={headerAction['data-test-subj']}
                  isDisabled={headerAction.disabled}
                >
                  {headerAction.label}
                </EuiButtonEmpty>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        ),
        content: <SpacesListView {...spacesListProps} hideTitle />,
      },
    ];
  }, [spacesRow, footerLinks, environmentLinks, environmentFooterLinks, spacesView]);

  return <EuiContextMenu css={contextMenuStyles} initialPanelId={ROOT_PANEL_ID} panels={panels} />;
};

interface ContextSwitcherPopoverContentProps {
  readonly spacesConfig: Omit<ContextSwitcherSpacesConfig, 'items'>;
  readonly footerLinks?: LinksListItem[];
  readonly closePopover: () => void;
}

export const ContextSwitcherPopoverContent = ({
  closePopover,
  footerLinks,
  spacesConfig,
}: ContextSwitcherPopoverContentProps) => {
  const { environmentContext, spaces, activeSpaceId, allowSpaceSolutionVisibility } =
    useContextSwitcherState();
  const activeSpace = useMemo(
    () => spaces.find((space) => space.id === activeSpaceId),
    [spaces, activeSpaceId]
  );

  const isDeployment = isDeploymentType(environmentContext);

  const { onSelect, search, isLoading, headerAction, footerAction } = spacesConfig;

  const selectableItems = useMemo(
    () =>
      spaces.map((space) =>
        mapSpaceToSelectableItem(space, activeSpaceId, allowSpaceSolutionVisibility)
      ),
    [spaces, activeSpaceId, allowSpaceSolutionVisibility]
  );

  const handleSpaceSelect = useCallback<SpacesListViewProps['onSelect']>(
    ({ item, event }) => {
      onSelect(item.id, event);

      // Keep popover open when opening in a new tab/window (cmd/ctrl/shift).
      if (event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }

      closePopover();
    },
    [onSelect, closePopover]
  );

  const withClosePopover = useCallback(
    (onClick?: () => void) => () => {
      closePopover();
      onClick?.();
    },
    [closePopover]
  );

  const withClosePopoverAction = useCallback(
    (action?: ActionConfig): ActionConfig | undefined =>
      action ? { ...action, onClick: withClosePopover(action.onClick) } : undefined,
    [withClosePopover]
  );

  const withClosePopoverLink = useCallback(
    (item: LinksListItem): LinksListItem => ({ ...item, onClick: withClosePopover(item.onClick) }),
    [withClosePopover]
  );

  const footerLinksWithClose = useMemo(
    () => footerLinks?.map(withClosePopoverLink),
    [footerLinks, withClosePopoverLink]
  );

  const environmentLinksWithClose = useMemo(
    () => environmentContext?.submenuItems.map(withClosePopoverLink) ?? [],
    [environmentContext?.submenuItems, withClosePopoverLink]
  );

  const environmentFooterLinksWithClose = useMemo(
    () => environmentContext?.submenuFooterAction?.map(withClosePopoverLink) ?? [],
    [environmentContext?.submenuFooterAction, withClosePopoverLink]
  );

  const searchPlaceholder = search?.placeholder;
  const searchThreshold = search?.threshold ?? SEARCH_THRESHOLD;
  const hasSearch = selectableItems.length >= searchThreshold;

  const searchConfig = useMemo<SpacesListViewProps['search']>(
    () =>
      hasSearch
        ? {
            enabled: true,
            props: {
              placeholder:
                searchPlaceholder ??
                i18n.translate('contextSwitcherComponents.searchPlaceholder', {
                  defaultMessage: 'Find a space',
                }),
              isClearable: true,
              'data-test-subj': 'contextSwitcherSpacesSearchInput',
            },
          }
        : undefined,
    [hasSearch, searchPlaceholder]
  );

  const spacesView = useMemo<SpacesListViewProps>(
    () => ({
      id: 'contextSwitcherSpacesList',
      title: SPACES_TITLE,
      headerAction: withClosePopoverAction(headerAction),
      items: selectableItems,
      onSelect: handleSpaceSelect,
      search: searchConfig,
      isLoading,
      noMatchesMessage: NO_SPACES_FOUND_MESSAGE,
      footerAction: withClosePopoverAction(footerAction),
    }),
    [
      withClosePopoverAction,
      headerAction,
      selectableItems,
      handleSpaceSelect,
      searchConfig,
      isLoading,
      footerAction,
    ]
  );

  const spacesRow = useMemo<ContextRowModel | undefined>(() => {
    if (!activeSpace) return undefined;

    const description =
      isDeployment && allowSpaceSolutionVisibility && activeSpace.solution ? (
        <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false} component="span">
          {activeSpace.solutionIcon && (
            <EuiFlexItem grow={false} component="span">
              <EuiIcon type={activeSpace.solutionIcon} size="s" aria-hidden={true} />
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false} component="span">
            {i18n.translate('contextSwitcherComponents.spacesRow.solutionDescription', {
              defaultMessage: '{solution} space',
              values: { solution: activeSpace.solution },
            })}
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : (
        i18n.translate('contextSwitcherComponents.spacesRow.simpleDescription', {
          defaultMessage: 'Space',
        })
      );

    return {
      id: 'spaces',
      label: activeSpace.name,
      prepend: activeSpace.avatar?.('l') ?? (
        <EuiAvatar type="space" name={activeSpace.name} size="l" />
      ),
      value: description,
      'data-test-subj': 'contextSwitcherSpacesRow',
    };
  }, [activeSpace, isDeployment, allowSpaceSolutionVisibility]);

  return environmentContext && spacesRow ? (
    <ContextSwitcherContextMenu
      spacesRow={spacesRow}
      footerLinks={footerLinksWithClose}
      environmentLinks={environmentLinksWithClose}
      environmentFooterLinks={environmentFooterLinksWithClose}
      spacesView={spacesView}
    />
  ) : (
    <SpacesListView {...spacesView} />
  );
};
