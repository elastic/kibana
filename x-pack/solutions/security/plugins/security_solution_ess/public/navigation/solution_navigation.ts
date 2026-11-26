/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { map, combineLatest, distinctUntilChanged, fromEvent, startWith } from 'rxjs';
import {
  defaultNavigationTree,
  ENTITY_ANALYTICS_PROTOTYPE_VERSION_EVENT,
} from '@kbn/security-solution-navigation/navigation_tree';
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

  // EA vision prototype: the Entity analytics panel depends on the active prototype version.
  const prototypeVersionChange$ = fromEvent(window, ENTITY_ANALYTICS_PROTOTYPE_VERSION_EVENT).pipe(
    startWith(null)
  );

  const navigationTree$ = combineLatest([
    chatExperience$,
    alertZeroEnabled$,
    prototypeVersionChange$,
  ]).pipe(
    map(([chatExperience, alertZeroEnabled]) =>
      createNavigationTree(services, chatExperience, alertZeroEnabled)
    )
  );

  combineLatest([
    navigation.isSolutionNavEnabled$,
    chatExperience$,
    alertZeroEnabled$,
    prototypeVersionChange$,
  ]).subscribe(
    ([isSolutionNavigationEnabled, chatExperience, alertZeroEnabled]) => {
      if (isSolutionNavigationEnabled) {
        securitySolution.setSolutionNavigationTree(
          createNavigationTree(services, chatExperience, alertZeroEnabled)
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
