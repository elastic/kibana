/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const EVERYTHING_SPACE_ID = 'everything_space';
export const NOTHING_SPACE_ID = 'nothing_space';

export const SPACE_IDS = [EVERYTHING_SPACE_ID, NOTHING_SPACE_ID] as const;

export type SpaceId = (typeof SPACE_IDS)[number];

// Shared with the suite that runs with security disabled; re-exported so specs read them from
// `testData`.
export type {
  Feature,
  FooCapabilities,
  RolesCapabilities,
  UiCapabilitiesResponse,
} from '../../../scout_ui_capabilities_common';
