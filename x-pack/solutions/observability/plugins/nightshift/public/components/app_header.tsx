/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import type { IconType } from '@elastic/eui';
import { AppHeader } from '@kbn/app-header';
import type { AppHeaderBack, AppHeaderTab } from '@kbn/app-header';
import type { AppMenuConfig, AppMenuRunActionParams } from '@kbn/core-chrome-app-menu-components';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../common/ebt_constants';
import { ScanIndicator } from './scan_indicator';

// The indicator renders nothing when idle, so the badge is always safe to pass.
const scanBadges = [
  {
    label: 'scans',
    renderCustomBadge: () => <ScanIndicator />,
  },
];

const nightshiftPageTitle = i18n.translate('xpack.nightshift.pageTitle', {
  defaultMessage: 'Elastic nightshift',
});

const automationsLabel = i18n.translate('xpack.nightshift.automationsLabel', {
  defaultMessage: 'Automations',
});

export const INVESTIGATIONS_PAGE_TITLE = i18n.translate(
  'xpack.nightshift.investigationsPage.title',
  {
    defaultMessage: 'Investigations',
  }
);

const investigateLabel = i18n.translate('xpack.nightshift.header.investigateButtonText', {
  defaultMessage: 'Investigate',
});

export const SETTINGS_PAGE_TITLE = i18n.translate('xpack.nightshift.settingsPage.title', {
  defaultMessage: 'Settings',
});

export const KNOWLEDGE_PAGE_TITLE = i18n.translate('xpack.nightshift.knowledgePage.title', {
  defaultMessage: 'Knowledge',
});

export const TEAMS_PAGE_TITLE = i18n.translate('xpack.nightshift.teamsPage.title', {
  defaultMessage: 'Teams',
});

export const SERVICES_PAGE_TITLE = i18n.translate('xpack.nightshift.servicesPage.title', {
  defaultMessage: 'Services',
});

export const SOURCES_PAGE_TITLE = i18n.translate('xpack.nightshift.sourcesPage.title', {
  defaultMessage: 'Sources',
});

export const DETECTION_PAGE_TITLE = i18n.translate('xpack.nightshift.detectionPage.title', {
  defaultMessage: 'Detections',
});

const sourcesLabel = i18n.translate('xpack.nightshift.sourcesLinkLabel', {
  defaultMessage: 'Sources',
});

const settingsLabel = i18n.translate('xpack.nightshift.settingsLinkLabel', {
  defaultMessage: 'Settings',
});

const settingsEbtProps = getEbtProps({
  action: NIGHTSHIFT_EBT_ACTIONS.VIEW_SETTINGS,
  element: NIGHTSHIFT_EBT_ELEMENTS.PAGE_HEADER,
});

const sourcesEbtProps = getEbtProps({
  action: NIGHTSHIFT_EBT_ACTIONS.VIEW_SOURCES,
  element: NIGHTSHIFT_EBT_ELEMENTS.PAGE_HEADER,
});

const startInvestigationEbtProps = getEbtProps({
  action: NIGHTSHIFT_EBT_ACTIONS.OPEN_START_INVESTIGATION,
  element: NIGHTSHIFT_EBT_ELEMENTS.PAGE_HEADER,
});

const applyEbtProps = (
  ebtProps: typeof settingsEbtProps,
  params?: AppMenuRunActionParams
): void => {
  if (!params) {
    return;
  }

  Object.entries(ebtProps).forEach(([attribute, value]) => {
    params.triggerElement.setAttribute(attribute, value);
  });
};

/** A button on the right of the header: the page's own actions (Add team, Manage with the API). */
export interface AppHeaderAction {
  id: string;
  label: string;
  iconType: IconType;
  testId: string;
  /** What a click does. Not used when `items` is set. */
  onClick?: () => void;
  /** A menu of choices in place of a click (the two options of a magic button). */
  items?: AppHeaderActionItem[];
}

export interface AppHeaderActionItem {
  id: string;
  label: string;
  iconType?: IconType;
  testId: string;
  /** Disabled with `disabledReason` as its tooltip. */
  disabled?: boolean;
  disabledReason?: string;
  onClick: () => void;
}

const popoverItemsOf = (items: AppHeaderActionItem[]) =>
  items.map((item) => ({
    id: item.id,
    label: item.label,
    iconType: item.iconType,
    testId: item.testId,
    disabled: item.disabled,
    ...(item.disabled && item.disabledReason ? { tooltipContent: item.disabledReason } : {}),
    run: () => item.onClick(),
  }));

export interface NightshiftAppHeaderProps {
  page?:
    | 'landing'
    | 'investigations'
    | 'automations'
    | 'detection'
    | 'knowledge'
    | 'settings'
    | 'sources'
    | 'teams'
    | 'services';
  hideMenu?: boolean;
  onSourcesClick?: () => void | Promise<void>;
  sourcesHref?: string;
  onSettingsClick?: () => void | Promise<void>;
  settingsHref?: string;
  /** Renders "Investigate" (opens the start investigation modal) as the primary action when set. */
  onStartInvestigationClick?: () => void;
  /** The page's main action, filled (for example "Add team"). Replaces Investigate. */
  primaryAction?: AppHeaderAction;
  /** Other actions of the page, as buttons beside the primary one. */
  actions?: AppHeaderAction[];
  tabs?: AppHeaderTab[];
  back?: AppHeaderBack;
}

export function NightshiftAppHeader({
  page = 'landing',
  hideMenu = false,
  onSourcesClick,
  sourcesHref,
  onSettingsClick,
  settingsHref,
  onStartInvestigationClick,
  primaryAction,
  actions,
  tabs,
  back,
}: NightshiftAppHeaderProps): React.ReactElement {
  const isLandingPage = page === 'landing';
  const isAutomationsPage = page === 'automations';
  const isDetectionPage = page === 'detection';
  const menu = useMemo<AppMenuConfig>(
    () => ({
      ...(onStartInvestigationClick && {
        primaryActionItem: {
          id: 'nightshiftStartInvestigation',
          label: investigateLabel,
          iconType: 'inspect',
          testId: 'o11yNightshiftAppStartInvestigationButton',
          run: (params?: AppMenuRunActionParams) => {
            applyEbtProps(startInvestigationEbtProps, params);
            onStartInvestigationClick();
          },
        },
      }),
      ...(!onStartInvestigationClick &&
        primaryAction && {
          primaryActionItem: primaryAction.items
            ? {
                id: primaryAction.id,
                label: primaryAction.label,
                iconType: primaryAction.iconType,
                testId: primaryAction.testId,
                items: popoverItemsOf(primaryAction.items),
              }
            : {
                id: primaryAction.id,
                label: primaryAction.label,
                iconType: primaryAction.iconType,
                testId: primaryAction.testId,
                run: () => primaryAction.onClick?.(),
              },
        }),
      items: [
        ...(actions ?? []).map((action) =>
          action.items
            ? {
                id: action.id,
                label: action.label,
                iconType: action.iconType,
                testId: action.testId,
                items: popoverItemsOf(action.items),
              }
            : {
                id: action.id,
                label: action.label,
                iconType: action.iconType,
                testId: action.testId,
                run: () => action.onClick?.(),
              }
        ),
        // The side nav moves between Home, Automations, Detections and Knowledge, so the
        // header only carries actions for the current page.
        // Landing: Settings in overflow.
        ...(isLandingPage && onSettingsClick && settingsHref
          ? [
              {
                id: 'nightshiftSettings',
                label: settingsLabel,
                iconType: 'gear' as const,
                href: settingsHref,
                run: (params?: AppMenuRunActionParams) => {
                  applyEbtProps(settingsEbtProps, params);
                  void onSettingsClick();
                },
                testId: 'nightshiftSettingsLink',
                overflow: true,
              },
            ]
          : []),

        // Detections: Sources as a button.
        ...(isDetectionPage && onSourcesClick && sourcesHref
          ? [
              {
                id: 'nightshiftSources',
                label: sourcesLabel,
                iconType: 'database' as const,
                href: sourcesHref,
                run: (params?: AppMenuRunActionParams) => {
                  applyEbtProps(sourcesEbtProps, params);
                  void onSourcesClick();
                },
                testId: 'nightshiftSourcesLink',
              },
            ]
          : []),
        // Detections and Automations: Settings as a button.
        ...((isDetectionPage || isAutomationsPage) && onSettingsClick && settingsHref
          ? [
              {
                id: 'nightshiftSettings',
                label: settingsLabel,
                iconType: 'gear' as const,
                href: settingsHref,
                run: (params?: AppMenuRunActionParams) => {
                  applyEbtProps(settingsEbtProps, params);
                  void onSettingsClick();
                },
                testId: 'nightshiftSettingsLink',
              },
            ]
          : []),

        // All other pages: no menu items.
      ],
    }),
    [
      isAutomationsPage,
      isDetectionPage,
      isLandingPage,
      onSourcesClick,
      onSettingsClick,
      onStartInvestigationClick,
      primaryAction,
      actions,
      settingsHref,
      sourcesHref,
    ]
  );

  return (
    <AppHeader
      title={
        page === 'investigations'
          ? INVESTIGATIONS_PAGE_TITLE
          : page === 'automations'
            ? automationsLabel
            : isDetectionPage
              ? DETECTION_PAGE_TITLE
              : page === 'knowledge'
                ? KNOWLEDGE_PAGE_TITLE
                : page === 'settings'
                  ? SETTINGS_PAGE_TITLE
                  : page === 'sources'
                    ? SOURCES_PAGE_TITLE
                    : page === 'teams'
                      ? TEAMS_PAGE_TITLE
                      : page === 'services'
                        ? SERVICES_PAGE_TITLE
                        : nightshiftPageTitle
      }
      back={back}
      tabs={tabs}
      badges={scanBadges}
      menu={hideMenu ? undefined : menu}
      docLink={hideMenu ? '' : undefined}
      spacing="compact"
    />
  );
}
