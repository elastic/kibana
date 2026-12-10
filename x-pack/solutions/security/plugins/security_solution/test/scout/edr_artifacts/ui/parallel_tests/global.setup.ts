/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEndpointArtifactsApiService, globalSetupHook } from '@kbn/scout-security';
import { setupFleetForEndpoint } from '../../../../../common/endpoint/data_loaders/setup_fleet_for_endpoint';
import {
  ARTIFACT_TAB_CASES,
  getEndpointArtifactListDefinition,
} from '../fixtures/artifact_tabs_test_data';
import { deleteGlobalArtifactItems } from '../fixtures/global_artifact_items';
import { seedEndpointFieldCapsDocs } from '../fixtures/seed_endpoint_field_caps';

globalSetupHook(
  'Prepare Fleet for EDR artifact policy-tab tests',
  async ({ kbnClient, esClient, log }) => {
    // Item-scoped suites share each agnostic artifact list across spec files
    // and create items through the API, which 404s until the list exists.
    // Create every list once here: two workers racing the create POST can
    // both pass the route's existence check and leave duplicate list
    // containers.
    const endpointArtifacts = getEndpointArtifactsApiService({ kbnClient, esClient, log });
    for (const { listId, listType } of ARTIFACT_TAB_CASES) {
      const { name, description } = getEndpointArtifactListDefinition(listId);
      log.debug(`[setup] ensuring the ${listId} exception list exists`);
      await endpointArtifacts.ensureList({ listId, name, description, type: listType });
    }
    // The item-scoped policy-tab suite breaks while a global item is on its
    // list, and no longer wipes the list first (see `global_artifact_items.ts`).
    await deleteGlobalArtifactItems(
      { kbnClient, esClient, log },
      ARTIFACT_TAB_CASES.map(({ listId }) => listId)
    );
    log.debug(
      '[setup] initializing Fleet and installing the endpoint package in the default space'
    );
    // Worker fixtures create policies in `/s/{space}`. EPM getInfo and
    // ensureInstalledPackage must already have the endpoint package in `default`
    // or the per-worker loader retries package-policy create for minutes.
    await setupFleetForEndpoint(kbnClient, log);
    // Event Filters / Endpoint Exceptions autocomplete needs field caps on the
    // endpoint events and alerts data streams. No Fleet Server or enrolled hosts.
    await seedEndpointFieldCapsDocs(esClient, log);
  }
);
