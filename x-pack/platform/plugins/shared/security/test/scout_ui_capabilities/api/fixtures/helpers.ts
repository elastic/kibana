/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiServicesFixture } from '@kbn/scout';

import { EVERYTHING_SPACE_ID, NOTHING_SPACE_ID } from './constants';
import type { Feature } from '../../../scout_ui_capabilities_common';

export const deleteScenarioSpaces = async (apiServices: ApiServicesFixture): Promise<void> => {
  await apiServices.spaces.delete(EVERYTHING_SPACE_ID);
  await apiServices.spaces.delete(NOTHING_SPACE_ID);
};

/**
 * Creates the space with every feature enabled and the space with every feature disabled that the
 * user-at-space scenarios run against.
 */
export const createScenarioSpaces = async (
  apiServices: ApiServicesFixture,
  features: Feature[]
): Promise<void> => {
  // A run that was interrupted before its teardown leaves these spaces behind, which would make the
  // creates below fail with a conflict. Deleting a missing space is a no-op.
  await deleteScenarioSpaces(apiServices);

  await apiServices.spaces.create({ id: EVERYTHING_SPACE_ID, disabledFeatures: [] });
  await apiServices.spaces.create({
    id: NOTHING_SPACE_ID,
    disabledFeatures: features.map(({ id }) => id),
  });
};
