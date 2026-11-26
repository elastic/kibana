/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import type { AppHeaderMenu } from '@kbn/app-header';
import { USE_NEW_ENTITY_ANALYTICS_HOME_PAGE_FLAG } from '../../../common/constants';
import { SecurityPageName } from '../../app/types';
import { SecurityAppHeader } from '../../common/components/app_header';
import { useKibana } from '../../common/lib/kibana';
import { useGetSecuritySolutionUrl } from '../../common/components/link_to';
import { useAllEntitiesOptions } from '../prototype/all_entities_options';
import {
  HUNT_WITH_AI_BUTTON_TEST_ID,
  HUNT_WITH_AI_LABEL,
  useHuntWithAi,
} from '../components/home/hunt_with_ai_button';
import { ALL_ENTITIES_PAGE_TITLE } from './translations';

const SETTINGS_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.homePage.settingsMenuItemLabel',
  { defaultMessage: 'Settings' }
);

const PRODUCT_TOUR_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.homePage.productTourMenuItemLabel',
  { defaultMessage: 'Product tour' }
);

export const ENTITY_ANALYTICS_HOME_MANAGEMENT_MENU_ITEM_TEST_ID =
  'entityAnalyticsHomeSettingsMenuItem';
export const ENTITY_ANALYTICS_HOME_PRODUCT_TOUR_MENU_ITEM_TEST_ID =
  'entityAnalyticsHomeProductTourMenuItem';

/** The header menu's link to the Entity analytics settings, behind the three dots. */
export const useEntityAnalyticsSettingsMenuItem = () => {
  const getSecuritySolutionUrl = useGetSecuritySolutionUrl();
  return useMemo(
    () => ({
      id: 'entityAnalyticsSettings',
      label: SETTINGS_LABEL,
      iconType: 'gear' as const,
      href: getSecuritySolutionUrl({
        deepLinkId: SecurityPageName.entityAnalyticsManagement,
      }),
      overflow: true as const,
      order: 1,
      testId: ENTITY_ANALYTICS_HOME_MANAGEMENT_MENU_ITEM_TEST_ID,
    }),
    [getSecuritySolutionUrl]
  );
};

export interface EntityAnalyticsHomeHeaderProps {
  /** Adds a Product tour menu item that starts the page tour. */
  onStartTour?: () => void;
}

export const EntityAnalyticsHomeHeader = React.memo(
  ({ onStartTour }: EntityAnalyticsHomeHeaderProps) => {
    const settingsItem = useEntityAnalyticsSettingsMenuItem();
    const { docLinks, featureFlags } = useKibana().services;
    // The new page's route drops the template padding that `largeBleed` reaches out of.
    const isNewHomePageEnabled = featureFlags.useBooleanValue(
      USE_NEW_ENTITY_ANALYTICS_HOME_PAGE_FLAG,
      true
    );

    const { huntWithAiInHeader } = useAllEntitiesOptions();
    const { isHuntWithAiAvailable, handleClick: huntWithAi } = useHuntWithAi();
    const hasHuntWithAi = huntWithAiInHeader && isHuntWithAiAvailable;

    const menu = useMemo<AppHeaderMenu>(
      () => ({
        // The app menu's own primary action slot: the header decides how and where it is drawn.
        ...(hasHuntWithAi && {
          primaryActionItem: {
            id: 'entityAnalyticsHuntWithAi',
            label: HUNT_WITH_AI_LABEL,
            iconType: 'productAgent' as const,
            run: () => huntWithAi(),
            testId: HUNT_WITH_AI_BUTTON_TEST_ID,
          },
        }),
        items: [
          settingsItem,
          ...(onStartTour
            ? [
                {
                  id: 'entityAnalyticsProductTour',
                  label: PRODUCT_TOUR_LABEL,
                  iconType: 'bulb' as const,
                  run: onStartTour,
                  overflow: true,
                  order: 2,
                  testId: ENTITY_ANALYTICS_HOME_PRODUCT_TOUR_MENU_ITEM_TEST_ID,
                },
              ]
            : []),
        ],
      }),
      [settingsItem, onStartTour, hasHuntWithAi, huntWithAi]
    );

    return (
      <SecurityAppHeader
        title={ALL_ENTITIES_PAGE_TITLE}
        menu={menu}
        spacing={isNewHomePageEnabled ? 'standard' : 'largeBleed'}
        docLink={docLinks.links.securitySolution.entityAnalytics.entityRiskScoring}
      />
    );
  }
);

EntityAnalyticsHomeHeader.displayName = 'EntityAnalyticsHomeHeader';
