/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { ALERTING_CASES_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';
import { ACL_FIELD, normalizeAclSource } from '@kbn/ols';
import type { StoredAcl } from '@kbn/ols';

import { ACTION_SAVED_OBJECT_TYPE } from '../constants/saved_objects';

const RAW_ID_PREFIX = `${ACTION_SAVED_OBJECT_TYPE}:`;

/**
 * Reads the stored ACLs of stored connectors in one space, as the internal user.
 * The map has one entry for each connector that exists in the space.
 * The value is undefined when the connector has no ACL.
 * Throws when the read fails or is partial.
 */
export type ConnectorAclReader = (params: {
  spaceId: string;
  ids: string[];
}) => Promise<Map<string, StoredAcl | undefined>>;

/**
 * Creates a reader that gets the ACLs with a direct read of the connector index. This is the
 * interim ACL source until Core provides a plugin-facing read.
 *
 * @param params.esClient A client that reads the connector index as the internal user.
 */
export const createConnectorAclReader =
  ({ esClient }: { esClient: ElasticsearchClient }): ConnectorAclReader =>
  async ({ spaceId, ids }) => {
    const acls = new Map<string, StoredAcl | undefined>();
    if (ids.length === 0) {
      return acls;
    }

    // Connectors are isolated to one space, so their raw IDs carry no namespace prefix.
    const { docs } = await esClient.mget<Record<string, unknown>>({
      index: ALERTING_CASES_SAVED_OBJECT_INDEX,
      ids: ids.map((id) => `${RAW_ID_PREFIX}${id}`),
      _source: ['type', 'namespaces', ACL_FIELD, `${ACL_FIELD}.*`],
    });

    for (const item of docs) {
      if ('error' in item) {
        throw new Error(`Failed to read the access control list of connector [${item._id}].`);
      }
      const source = item._source;
      if (!item.found || !source) {
        continue;
      }

      const { type, namespaces, ...rest } = source;
      if (type !== ACTION_SAVED_OBJECT_TYPE) {
        continue;
      }
      if (!Array.isArray(namespaces) || !namespaces.includes(spaceId)) {
        continue;
      }

      acls.set(item._id.slice(RAW_ID_PREFIX.length), normalizeAclSource(rest));
    }

    return acls;
  };
