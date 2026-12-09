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
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiContextMenuPanelTitle,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ContextRowLabel } from './blocks/context_row';
import { SEARCH_THRESHOLD } from './constants';
import { createContextMenuStyles } from './context_menu.styles';
import { useContextSwitcherState } from './context';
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

type PanelId = 'root' | 'spaces';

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

const renderLinkItem = (link: LinksListItem) => (
  <EuiContextMenuItem
    key={link.id}
    icon={link.iconType}
    href={link.href}
    onClick={link.onClick}
    external={link.external}
    target={link.external ? '_blank' : undefined}
    disabled={link.disabled}
    data-test-subj={link['data-test-subj']}
  >
    {link.label}
  </EuiContextMenuItem>
);

const ContextSwitcherContextMenu = ({
  spacesRow,
  footerLinks,
  environmentLinks,
  environmentFooterLinks,
  spacesView,
}: ContextSwitcherContextMenuProps) => {
  const { euiTheme } = useEuiTheme();
  const styles = useMemo(() => createContextMenuStyles({ euiTheme }), [euiTheme]);
  const spacesTitleId = useGeneratedHtmlId({ prefix: 'contextSwitcherSpacesTitle' });
  const [activePanel, setActivePanel] = useState<PanelId>('root');
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [shouldFocusRootItem, setShouldFocusRootItem] = useState(false);
  const backButtonRef = useRef<HTMLButtonElement>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (activePanel === 'spaces') {
      backButtonRef.current?.focus({ preventScroll: true });
    }
  }, [activePanel]);

  const navigateTo = useCallback((target: PanelId) => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    // Defer past EuiOutsideClickDetector's current click event so unmounting the clicked button
    // does not appear as an outside click to EuiPopover.
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
    }

    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      setActivePanel(target);
      setShouldFocusRootItem(target === 'root');
      setIsTransitioning(!prefersReducedMotion);
    });
  }, []);

  const handleOpenSpaces = useCallback(() => navigateTo('spaces'), [navigateTo]);
  const handleBackToRoot = useCallback(() => navigateTo('root'), [navigateTo]);

  const handleShowNextPanel = useCallback(
    (itemIndex?: number) => {
      if (itemIndex === 0) {
        navigateTo('spaces');
      }
    },
    [navigateTo]
  );

  const handleBackKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'ArrowLeft' && document.activeElement === backButtonRef.current) {
        event.preventDefault();
        event.stopPropagation();
        navigateTo('root');
      }
    },
    [navigateTo]
  );

  const handleTransitionEnd = useCallback((event: React.AnimationEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) {
      setIsTransitioning(false);
    }
  }, []);

  const rootItems = useMemo(() => {
    const items: React.ReactElement[] = [
      <EuiContextMenuItem
        key={spacesRow.id}
        icon={spacesRow.prepend}
        hasPanel
        aria-haspopup="true"
        disabled={spacesRow.disabled}
        aria-label={spacesRow.ariaLabel}
        data-test-subj={spacesRow['data-test-subj']}
        onClick={handleOpenSpaces}
      >
        <ContextRowLabel row={spacesRow} />
      </EuiContextMenuItem>,
    ];

    if (footerLinks?.length) {
      items.push(<EuiHorizontalRule key="footer-links-separator" margin="xs" role="separator" />);
      items.push(...footerLinks.map(renderLinkItem));
    }

    items.push(...environmentLinks.map(renderLinkItem));

    if (environmentFooterLinks.length) {
      items.push(
        <EuiHorizontalRule key="environment-footer-separator" margin="xs" role="separator" />
      );
      items.push(...environmentFooterLinks.map(renderLinkItem));
    }

    return items;
  }, [spacesRow, footerLinks, environmentLinks, environmentFooterLinks, handleOpenSpaces]);

  const { headerAction, ...spacesListProps } = spacesView;
  const direction = activePanel === 'spaces' ? 'next' : 'previous';

  const rootPanel = (
    <EuiContextMenuPanel
      items={rootItems}
      showNextPanel={handleShowNextPanel}
      initialFocusedItemIndex={shouldFocusRootItem ? 0 : undefined}
    />
  );

  const spacesPanel = (
    <EuiContextMenuPanel initialFocusedItemIndex={-1}>
      <EuiFlexGroup direction="column" gutterSize="s">
        <EuiFlexItem>
          <EuiFlexGroup
            alignItems="center"
            justifyContent="spaceBetween"
            gutterSize="xs"
            responsive={false}
          >
            <EuiFlexItem grow onKeyDown={handleBackKeyDown}>
              <EuiContextMenuPanelTitle
                id={spacesTitleId}
                title={spacesView.title}
                onClose={handleBackToRoot}
                buttonRef={backButtonRef}
              />
            </EuiFlexItem>
            {headerAction && (
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="s"
                  onClick={headerAction.onClick}
                  data-test-subj={headerAction['data-test-subj']}
                  isDisabled={headerAction.disabled}
                >
                  {headerAction.label}
                </EuiButtonEmpty>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        </EuiFlexItem>
        <EuiFlexItem>
          <div aria-labelledby={spacesTitleId}>
            <SpacesListView {...spacesListProps} hideTitle />
          </div>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiContextMenuPanel>
  );

  const outgoingPanel = activePanel === 'spaces' ? rootPanel : spacesPanel;
  const outgoingKey: PanelId = activePanel === 'spaces' ? 'root' : 'spaces';
  const incomingPanel = activePanel === 'spaces' ? spacesPanel : rootPanel;

  return (
    <div css={styles.container}>
      {isTransitioning && (
        <div
          key={outgoingKey}
          aria-hidden="true"
          css={styles.outgoing(direction)}
          onAnimationEnd={handleTransitionEnd}
        >
          {outgoingPanel}
        </div>
      )}
      <div key={activePanel} css={isTransitioning ? styles.incoming(direction) : undefined}>
        {incomingPanel}
      </div>
    </div>
  );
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
