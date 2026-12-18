/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const FLEET_SHOW_AGENTLESS_RESOURCES_STORAGE_KEY = 'fleet:showAgentlessResources';

/** Fleet only shows the agents and policies of agentless deployments when this debug toggle is on. */
export const showsAgentlessResourcesInFleet = (): boolean => {
  try {
    return window.localStorage.getItem(FLEET_SHOW_AGENTLESS_RESOURCES_STORAGE_KEY) === 'true';
  } catch (error) {
    return false;
  }
};
