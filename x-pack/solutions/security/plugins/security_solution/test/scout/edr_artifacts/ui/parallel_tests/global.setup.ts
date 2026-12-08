/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENDPOINT_ARTIFACT_LISTS } from '@kbn/securitysolution-list-constants';
import { getEndpointArtifactsApiService, globalSetupHook } from '@kbn/scout-security';
import { setupFleetForEndpoint } from '../../../../../common/endpoint/data_loaders/setup_fleet_for_endpoint';
import { ARTIFACT_TAB_CASES } from '../fixtures/artifact_tabs_test_data';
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
    const listDefinitions = Object.values(ENDPOINT_ARTIFACT_LISTS);
    for (const { listId, listType } of ARTIFACT_TAB_CASES) {
      const definition = listDefinitions.find(({ id }) => id === listId);
      log.debug(`[setup] ensuring the ${listId} exception list exists`);
      await endpointArtifacts.ensureList({
        listId,
        name: definition?.name,
        description: definition?.description,
        type: listType,
      });
    }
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
