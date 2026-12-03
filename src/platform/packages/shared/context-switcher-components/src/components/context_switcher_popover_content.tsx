/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  useEuiTheme,
  EuiAvatar,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiContextMenu,
  type EuiContextMenuPanelDescriptor,
  type EuiContextMenuPanelItemDescriptor,
} from '@elastic/eui';
import { i18n } from "@kbn/i18n";
import React, { useMemo, useCallback } from "react";
import type { ReactElement } from "react";
import { FormattedMessage } from "@kbn/i18n-react";
import { SEARCH_THRESHOLD, POPOVER_WIDTH_PX } from "./constants";
import { useContextSwitcherState } from "./state";
import type { ContextSwitcherSpacesConfig, LinksListItem, ActionConfig } from "./types";
import { isProjectType, isDeploymentType } from "./utils";
import { SpacesListView, mapSpaceToSelectableItem } from "./views/spaces_list";
import type { SpacesListViewProps } from "./views/spaces_list";
import { ContextRowLabel } from "./blocks/context_row";

const SUBMENU_TITLES: Record<'project' | 'deployment', string> = {
    project: i18n.translate('contextSwitcherComponents.submenuTitle.projects', {
      defaultMessage: 'My projects',
    }),
    deployment: i18n.translate('contextSwitcherComponents.submenuTitle.deployments', {
      defaultMessage: 'My deployments',
    }),
};

const SPACES_TITLE = i18n.translate('contextSwitcherComponents.spacesTitle', {
    defaultMessage: 'My spaces',
});

const ROOT_PANEL_ID = 'root';
const SPACES_PANEL_ID = 'spaces';

interface ContextSwitcherContextMenuProps {
    readonly rootView: Omit<ContextMenuViewProps, 'onClickEnvironmentRow' | 'onClickSpacesRow'>;
    readonly environmentSubmenuView: Omit<ContextSubmenuViewProps, 'onBack'>;
    readonly spacesSubmenuView: Omit<SpacesListViewProps, 'onBack'>;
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

const actionToMenuItem = (action: ActionConfig): EuiContextMenuPanelItemDescriptor => ({
    key: action.id,
    name: action.label,
    icon: 'plus',
    href: action.href,
    onClick: action.onClick,
    external: action.external,
    target: action.external ? '_blank' : undefined,
    disabled: action.disabled,
    'data-test-subj': action['data-test-subj'],
});

/**
 * Two step popover content built on `EuiContextMenu`.
 * The root panel links to the environment and spaces panels. `EuiContextMenu` owns the
 * panel navigation, the transitions and the back button (rendered from each panel's `title`).
 */
const ContextSwitcherContextMenu = ({
    rootView,
    environmentSubmenuView,
    spacesSubmenuView,
}: ContextSwitcherContextMenuProps) => {
    const { spacesRow, footerLinks } = rootView;
    const { items: environmentItems, footerAction: environmentFooterAction } = environmentSubmenuView;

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

        const environmentPanelItems: EuiContextMenuPanelItemDescriptor[] = environmentItems.map(linkToMenuItem);

        if (environmentFooterAction) {
            environmentPanelItems.push({ key: 'environment-footer-separator', isSeparator: true, margin: 'xs' });
            environmentPanelItems.push(actionToMenuItem(environmentFooterAction));
        }

        rootItems.push(...environmentPanelItems);

        return [
            {
                id: ROOT_PANEL_ID,
                width: POPOVER_WIDTH_PX,
                items: rootItems,
            },
            {
                id: SPACES_PANEL_ID,
                title: spacesSubmenuView.title,
                width: POPOVER_WIDTH_PX,
                // The panel title (with back button) is rendered by EuiContextMenu.
                content: <SpacesListView {...spacesSubmenuView} hideTitle />,
            },
        ];
    }, [
        spacesRow,
        footerLinks,
        environmentItems,
        environmentFooterAction,
        spacesSubmenuView,
    ]);

    return <EuiContextMenu initialPanelId={ROOT_PANEL_ID} panels={panels} />;
};

interface ContextSwitcherPopoverContentProps {
    readonly spacesConfig: Omit<ContextSwitcherSpacesConfig, 'items'>;
    readonly footerLinks?: LinksListItem[];
    readonly closePopover: () => void;
}

export const ContextSwitcherPopoverContent = ({ closePopover, footerLinks, spacesConfig }: ContextSwitcherPopoverContentProps) => {
    const { euiTheme } = useEuiTheme();
    const { environmentContext, spaces, activeSpaceId } = useContextSwitcherState();
    const activeSpace = useMemo(() => spaces.find((space) => space.id === activeSpaceId), [spaces, activeSpaceId]);
  
    const isProject = isProjectType(environmentContext);
    const isDeployment = isDeploymentType(environmentContext);
  
    const selectableItems = useMemo(
      () => spaces.map((space) => mapSpaceToSelectableItem(space, activeSpaceId)),
      [spaces, activeSpaceId]
    );
  
    const handleSpaceSelect = useCallback<SpacesListViewProps['onSelect']>(
      ({ item, event }) => {
        spacesConfig.onSelect(item.id, event);
  
        // Keep popover open when opening in a new tab/window (cmd/ctrl/shift).
        if (event.ctrlKey || event.metaKey || event.shiftKey) {
          return;
        }
  
        closePopover();
      },
      [spacesConfig, closePopover]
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
  
    const environmentItemsWithClose = useMemo(
      () => environmentContext?.submenuItems.map(withClosePopoverLink) ?? [],
      [environmentContext, withClosePopoverLink]
    );
  
    const searchConfig =
      selectableItems.length >= (spacesConfig.search?.threshold ?? SEARCH_THRESHOLD)
        ? {
            enabled: true,
            props: {
              placeholder:
              spacesConfig.search?.placeholder ??
                i18n.translate('contextSwitcherComponents.searchPlaceholder', {
                  defaultMessage: 'Find a space',
                }),
              isClearable: true,
              'data-test-subj': 'contextSwitcherSpacesSearchInput',
            },
          }
        : undefined;
  
    const spacesViewProps = {
      id: 'contextSwitcherSpacesList',
      title: SPACES_TITLE,
      headerAction: withClosePopoverAction(spacesConfig.headerAction),
      items: selectableItems,
      onSelect: handleSpaceSelect,
      search: searchConfig,
      isLoading: spacesConfig.isLoading,
      noMatchesMessage: (
        <FormattedMessage
          id="contextSwitcherComponents.spacesList.noSpacesFound"
          defaultMessage="No spaces found"
        />
      ),
      footerAction: withClosePopoverAction(spacesConfig.footerAction),
    };
  
    const environmentDescription = isProject
      ? i18n.translate('contextSwitcherComponents.environmentContext.projectDescription', {
          defaultMessage: '{solution} project',
          values: { solution: activeSpace?.solution },
        })
      : i18n.translate('contextSwitcherComponents.environmentContext.deploymentDescription', {
          defaultMessage: 'Deployment',
        });
  
    const environmentIcon: ReactElement | undefined =
      isProject && activeSpace?.solutionIcon ? (
        <EuiAvatar
          type="space"
          name={activeSpace.solution ?? ''}
          iconType={activeSpace.solutionIcon}
          iconSize="m"
          size="l"
          color={euiTheme.colors.backgroundBaseSubdued}
        />
      ) : undefined;
  
    const spacesDescription =
      isDeployment && activeSpace?.solution ? (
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
    
    return (
      environmentContext && activeSpace ? (
        <ContextSwitcherContextMenu
          rootView={{
            environmentRow: {
              id: environmentContext.environmentType,
              label: environmentContext.name,
              value: environmentDescription,
              prepend: environmentIcon,
              'data-test-subj': 'contextSwitcherEnvironmentRow',
            },
            spacesRow: {
              id: 'spaces',
              label: activeSpace.name,
              prepend: activeSpace.avatar?.('l') ?? (
                <EuiAvatar type="space" name={activeSpace.name} size="l" />
              ),
              value: spacesDescription,
              'data-test-subj': 'contextSwitcherSpacesRow',
            },
            footerLinks: footerLinksWithClose,
          }}
          environmentSubmenuView={{
            title: SUBMENU_TITLES[environmentContext.environmentType],
            items: environmentItemsWithClose,
            footerAction: withClosePopoverAction(environmentContext.submenuFooterAction),
          }}
          spacesSubmenuView={spacesViewProps}
        />
      ) : (
        <SpacesListView {...spacesViewProps} />
      ) 
    );
};
