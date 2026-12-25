/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsType } from '@kbn/core/server';

export const EVALS_CI_BUILDKITE_TOKEN_SAVED_OBJECT_TYPE = 'evals-ci-buildkite-token' as const;

export interface EvalsCiBuildkiteTokenAttributes {
  /** User profile uid (or username without user profiles) the token belongs to. */
  owner: string;
  /**
   * The user's personal Buildkite API access token.
   * Encrypted at rest via Encrypted Saved Objects.
   */
  token: string;
  createdAt: string;
  updatedAt: string;
}

export const evalsCiBuildkiteTokenSavedObjectType: SavedObjectsType = {
  name: EVALS_CI_BUILDKITE_TOKEN_SAVED_OBJECT_TYPE,
  hidden: true,
  namespaceType: 'agnostic',
  mappings: {
    dynamic: false,
    properties: {
      owner: { type: 'keyword' },
      token: { type: 'binary' },
      createdAt: { type: 'date' },
      updatedAt: { type: 'date' },
    },
  },
  management: {
    importableAndExportable: false,
  },
};
