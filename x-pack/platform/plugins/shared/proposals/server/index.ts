/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginInitializerContext } from '@kbn/core/server';
export { config } from './config';

// Lazy-imported so a disabled plugin never parses its implementation.
export async function plugin(initializerContext: PluginInitializerContext) {
  const { ProposalsPlugin } = await import('./plugin');
  return new ProposalsPlugin(initializerContext);
}

export type { ActionCatalogClient, ProposalsPluginSetup, ProposalsPluginStart } from './types';
export type { ActionCatalogManagedFilter, ListActionsOptions } from './services/action_catalog';

// The errors a caller of the service has to recognise: `get` and `getLatestRevision` throw
// `ProposalNotFoundError` for an id nothing is under, `create` throws
// `ProposalAlreadyExistsError` for a caller-chosen id that is taken, and `getLatestRevisions`
// throws `ProposalLookupTruncatedError` rather than return a partial answer. They carry no
// dependencies, so exporting them does not defeat the lazy import above.
export {
  ProposalAlreadyExistsError,
  ProposalConflictError,
  ProposalForbiddenError,
  ProposalLookupTruncatedError,
  ProposalNotFoundError,
} from './services/errors';
