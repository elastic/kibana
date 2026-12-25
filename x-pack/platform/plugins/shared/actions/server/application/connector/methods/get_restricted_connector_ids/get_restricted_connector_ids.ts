/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { generalAccessPermits } from '@kbn/ols';

import { CONNECTOR_ACCESS_POLICY } from '../../../../../common/access_policy';
import type { ActionsClientContext } from '../../../../actions_client';
import { createConnectorAclReader } from '../../../../lib/connector_acl_reader';
import { getConnectorOls, getConnectorSpaceId } from '../../../../lib/connector_access';

export interface GetRestrictedConnectorIdsParams {
  context: ActionsClientContext;
  ids: string[];
}

/** Returns the stored connectors whose general access does not let everyone run them. */
export const getRestrictedConnectorIds = async ({
  context,
  ids,
}: GetRestrictedConnectorIdsParams): Promise<string[]> => {
  const storedIds = [...new Set(ids)].filter(
    (id) => !context.inMemoryConnectors.some((connector) => connector.id === id)
  );
  if (storedIds.length === 0 || !getConnectorOls(context)) {
    return [];
  }

  // The read runs as the internal user, so a connector the caller cannot view is classified too.
  const readConnectorAcls = createConnectorAclReader({
    esClient: context.scopedClusterClient.asInternalUser,
  });
  const acls = await readConnectorAcls({ spaceId: getConnectorSpaceId(context), ids: storedIds });

  // A connector without a document is unrestricted, so a missing connector gets no new failure.
  return storedIds.filter(
    (id) => acls.has(id) && !generalAccessPermits(CONNECTOR_ACCESS_POLICY, acls.get(id), 'execute')
  );
};
