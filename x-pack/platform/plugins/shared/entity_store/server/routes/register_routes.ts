/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  registerInstall,
  registerUninstall,
  registerStop,
  registerStart,
  registerUpdateApiKey,
  registerStatus,
  registerForceLogExtraction,
  registerStartMaintainer,
  registerStopMaintainer,
  registerGetMaintainers,
  registerInitMaintainers,
  registerRunMaintainer,
  registerForceHistorySnapshot,
  registerSystemEventsSetup,
  registerEnableHistorySnapshot,
  registerDisableHistorySnapshot,
  registerCRUDCreate,
  registerCRUDUpdate,
  registerCRUDBulkUpdate,
  registerCRUDGet,
  registerCRUDDelete,
  registerResolutionLink,
  registerResolutionUnlink,
  registerResolutionGroup,
  registerResolutionRulesList,
  registerResolutionEntityCheck,
  registerResolutionRulesHealth,
  registerResolutionRulesEnable,
  registerResolutionRulesDisable,
  registerCustomResolutionRulesRoutes,
  registerUpdate,
  registerCheckPrivileges,
  registerEngineConfig,
  registerInternalStart,
  registerInternalStop,
} from './apis';
import type { EntityStorePluginRouter } from '../types';

export function registerRoutes(router: EntityStorePluginRouter) {
  registerInstall(router);
  registerStop(router);
  registerStatus(router);
  registerUninstall(router);
  registerForceLogExtraction(router);
  registerForceHistorySnapshot(router);
  registerSystemEventsSetup(router);
  registerEnableHistorySnapshot(router);
  registerDisableHistorySnapshot(router);
  registerCheckPrivileges(router);
  registerCRUDCreate(router);
  registerCRUDUpdate(router);
  registerCRUDBulkUpdate(router);
  registerCRUDGet(router);
  registerCRUDDelete(router);
  registerStart(router);
  registerUpdateApiKey(router);
  registerUpdate(router);
  registerEngineConfig(router);
  registerInternalStart(router);
  registerInternalStop(router);
  registerResolutionLink(router);
  registerResolutionUnlink(router);
  registerResolutionGroup(router);
  registerResolutionRulesList(router);
  registerResolutionEntityCheck(router);
  registerResolutionRulesHealth(router);
  registerResolutionRulesEnable(router);
  registerResolutionRulesDisable(router);
  registerCustomResolutionRulesRoutes(router);
  registerStartMaintainer(router);
  registerStopMaintainer(router);
  registerGetMaintainers(router);
  registerInitMaintainers(router);
  registerRunMaintainer(router);
}
