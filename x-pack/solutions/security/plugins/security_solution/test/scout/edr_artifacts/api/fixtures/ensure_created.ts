/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEndpointArtifactsApiService } from '@kbn/scout-security';
import {
  getEndpointArtifactListDefinition,
  type ArtifactTabCase,
} from '../../ui/fixtures/artifact_tabs_test_data';

/** Same headers and version the artifact pages' `ExceptionsListApiClient` sends. */
export const INTERNAL_HEADERS = {
  'kbn-xsrf': 'scout',
  'x-elastic-internal-origin': 'kibana',
  'elastic-api-version': '1',
};

/** Request body for `POST /internal/api/exception_lists/_create`, as the artifact pages send it. */
export const ensureCreatedBody = (listId: string, type: string) => {
  const { name, description } = getEndpointArtifactListDefinition(listId);
  return { list_id: listId, type, name, description, namespace_type: 'agnostic' };
};

/**
 * Creates the given lists as the admin when they are missing. A read-only user
 * gets 403 from the route when the list does not exist yet: creating it writes
 * the list saved object, which needs write access.
 */
export const ensureArtifactListsExist = async (
  clients: Parameters<typeof getEndpointArtifactsApiService>[0],
  cases: Array<Pick<ArtifactTabCase, 'listId' | 'listType'>>
): Promise<void> => {
  const endpointArtifacts = getEndpointArtifactsApiService(clients);
  for (const { listId, listType } of cases) {
    const { name, description } = getEndpointArtifactListDefinition(listId);
    await endpointArtifacts.ensureList({ listId, name, description, type: listType });
  }
};
