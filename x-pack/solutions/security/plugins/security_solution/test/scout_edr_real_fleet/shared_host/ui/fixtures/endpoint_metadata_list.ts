/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { fetchEndpointMetadataList } from '../../../../../scripts/endpoint/common/endpoint_metadata_services';

/** Fails on the known cause of #218441 and #219860 (the host drops out of the list) before any UI assertion. */
export const expectHostInMetadataList = async (
  kbnClient: KbnClient,
  agentId: string
): Promise<void> => {
  const { data } = await fetchEndpointMetadataList(kbnClient, {
    kuery: `united.endpoint.agent.id: "${agentId}"`,
  });
  expect(
    data.map(({ metadata }) => metadata.agent.id),
    `agent ${agentId} in the endpoint metadata list`
  ).toContain(agentId);
};
