/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { map, combineLatest, distinctUntilChanged } from 'rxjs';
import { ENTITY_ANALYTICS_REIMAGINE_NAVIGATION_FLAG } from '@kbn/security-solution-plugin/common';
import { defaultNavigationTree } from '@kbn/security-solution-navigation/navigation_tree';
import { AI_CHAT_EXPERIENCE_TYPE } from '@kbn/management-settings-ids';
import type { AIChatExperience } from '@kbn/ai-assistant-common';

import { type Services } from '../common/services';
import { SOLUTION_NAME } from './translations';
import { createNavigationTree } from './navigation_tree';

export const registerSolutionNavigation = async (services: Services) => {
  const { securitySolution, navigation } = services;

  const chatExperience$ = services.settings.client.get$<AIChatExperience>(AI_CHAT_EXPERIENCE_TYPE);

  const alertZeroEnabled$ = services.application.applications$.pipe(
    map(defaultNavigationTree.isAlertZeroNavVisible),
    distinctUntilChanged()
  );

  const entityAnalyticsReimagineNavigation$ = services.featureFlags.getBooleanValue$(
    ENTITY_ANALYTICS_REIMAGINE_NAVIGATION_FLAG,
    false
  );

  const navigationTree$ = combineLatest([
    chatExperience$,
    alertZeroEnabled$,
    entityAnalyticsReimagineNavigation$,
  ]).pipe(
    map(([chatExperience, alertZeroEnabled, isEntityAnalyticsReimagineNavigationEnabled]) =>
      createNavigationTree(
        services,
        chatExperience,
        alertZeroEnabled,
        isEntityAnalyticsReimagineNavigationEnabled
      )
    )
  );

  combineLatest([
    navigation.isSolutionNavEnabled$,
    chatExperience$,
    alertZeroEnabled$,
    entityAnalyticsReimagineNavigation$,
  ]).subscribe(
    ([
      isSolutionNavigationEnabled,
      chatExperience,
      alertZeroEnabled,
      isEntityAnalyticsReimagineNavigationEnabled,
    ]) => {
      if (isSolutionNavigationEnabled) {
        securitySolution.setSolutionNavigationTree(
          createNavigationTree(
            services,
            chatExperience,
            alertZeroEnabled,
            isEntityAnalyticsReimagineNavigationEnabled
          )
        );
      } else {
        securitySolution.setSolutionNavigationTree(null);
      }
    }
  );

  navigation.addSolutionNavigation({
    id: 'security',
    title: SOLUTION_NAME,
    icon: 'logoSecurity',
    navigationTree$,
    ownerPluginId: 'securitySolutionEss',
  });
};
