/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient } from '@kbn/scout-security';
import { fetchEndpointMetadataList } from '../../../../../scripts/endpoint/common/endpoint_metadata_services';
import { scopeKbnClientToSpace } from '../../../edr_response_actions/common/scope_kbn_client_to_space';

/** Throws when the space holds an endpoint host, which hides the endpoint list empty states. */
export const assertNoEndpointHost = async (
  kbnClient: KbnClient,
  spaceId: string
): Promise<void> => {
  const hosts = await fetchEndpointMetadataList(scopeKbnClientToSpace(kbnClient, spaceId), {
    pageSize: 100,
  });
  if (hosts.total > 0) {
    const agentIds = hosts.data.map(({ metadata }) => metadata.agent.id).join(', ');
    throw new Error(
      `Space "${spaceId}" must hold no host for the endpoint list to show an onboarding empty ` +
        `state, but it has ${hosts.total} endpoint metadata hosts, agent ids: ${agentIds}`
    );
  }
};
