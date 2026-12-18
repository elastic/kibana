/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import * as Rx from 'rxjs';
import { firstValueFrom, map, switchMap, tap } from 'rxjs';
import { AI_CHAT_EXPERIENCE_TYPE } from '@kbn/management-settings-ids';
import type { AIChatExperience } from '@kbn/ai-assistant-common';
import { ENTITY_ANALYTICS_NEW_NAVIGATION_FLAG } from '@kbn/security-solution-plugin/common';
import { defaultNavigationTree } from '@kbn/security-solution-navigation/navigation_tree';
import { WORKFLOWS_UI_SETTING_ID } from '@kbn/workflows/common/constants';
import { ProductLine } from '../../common/product';
import type { SecurityProductTypes } from '../../common/config';
import { type Services } from '../common/services';
import { createAiNavigationTree } from './ai_navigation/ai_navigation_tree';
import { createNavigationTree } from './navigation_tree';

export const registerSolutionNavigation = async (
  services: Services,
  productTypes: SecurityProductTypes
) => {
  const shouldUseAINavigation = productTypes.some(
    (productType) => productType.product_line === ProductLine.aiSoc
  );

  // Do not pass a defaultOverride: when userValue is unset, get() must use the registered
  // default (e.g. Agent for security spaces from aiAssistantManagementSelection), not Classic.
  const chatExperience$ = services.settings.client.get$<AIChatExperience>(AI_CHAT_EXPERIENCE_TYPE);

  // Get initial chat experience for setting initial navigation tree
  const initialChatExperience = await firstValueFrom(chatExperience$);

  // Same as chat experience: no defaultOverride so unset values use the registered default
  // (workflows:ui:enabled defaults to true in workflows_management).
  const workflowsUiEnabled$ = services.settings.client.get$<boolean>(WORKFLOWS_UI_SETTING_ID);
  const workflowsUiEnabled = await firstValueFrom(workflowsUiEnabled$);

  const alertZeroEnabled = await firstValueFrom(
    services.application.applications$.pipe(map(defaultNavigationTree.isAlertZeroNavVisible))
  );

  // The AI SOC tree has no Entity analytics entry, so only the classic tree follows the flag.
  const navigationTreeByFlag$ = shouldUseAINavigation
    ? Rx.of(createAiNavigationTree(services, initialChatExperience, workflowsUiEnabled))
    : services.featureFlags
        .getBooleanValue$(ENTITY_ANALYTICS_NEW_NAVIGATION_FLAG, false)
        .pipe(
          switchMap((isEntityAnalyticsNewNavigationEnabled) =>
            createNavigationTree(
              services,
              initialChatExperience,
              alertZeroEnabled,
              isEntityAnalyticsNewNavigationEnabled
            )
          )
        );

  const navigationTree$ = navigationTreeByFlag$.pipe(
    tap((navigationTree) => services.securitySolution.setSolutionNavigationTree(navigationTree))
  );

  services.navigation.initNavigation('security', navigationTree$, 'securitySolutionServerless');
};
