/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { ALERTING_CASES_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';
import { normalizeAclSource } from '@kbn/ols';
import type { StoredAcl } from '@kbn/ols';

import { ACTION_SAVED_OBJECT_TYPE } from '../constants/saved_objects';

const RAW_ID_PREFIX = `${ACTION_SAVED_OBJECT_TYPE}:`;

/**
 * Reads the stored ACLs of connectors in one space. The result has 1 entry for each connector that
 * exists, and the entry is `undefined` when the connector has no ACL.
 */
export type ConnectorAclReader = (params: {
  spaceId: string;
  ids: string[];
}) => Promise<Map<string, StoredAcl | undefined>>;

/**
 * Creates a reader that gets the connector documents as the internal user, so that connectors the
 * caller cannot view are read too. It throws on any failure, so that a decision never relies on a
 * partial read.
 *
 * This is the interim ACL source until Core provides a plugin-facing read.
 */
export const createConnectorAclReader =
  ({ esClient }: { esClient: ElasticsearchClient }): ConnectorAclReader =>
  async ({ spaceId, ids }) => {
    const acls = new Map<string, StoredAcl | undefined>();
    if (ids.length === 0) {
      return acls;
    }

    const { docs } = await esClient.mget({
      index: ALERTING_CASES_SAVED_OBJECT_INDEX,
      ids: ids.map((id) => `${RAW_ID_PREFIX}${id}`),
      _source: ['type', 'namespaces', 'acl', 'acl.*'],
    });

    for (const doc of docs) {
      if ('error' in doc) {
        throw new Error(`Failed to read connector "${doc._id}": ${doc.error.type}`);
      }
      if (!doc.found) {
        continue;
      }

      const source = doc._source as Record<string, unknown> | undefined;
      const { type, namespaces } = source ?? {};
      // Connectors are isolated to one space. A document of another type or space does not count.
      if (
        type !== ACTION_SAVED_OBJECT_TYPE ||
        !Array.isArray(namespaces) ||
        !namespaces.includes(spaceId)
      ) {
        continue;
      }

      acls.set(doc._id.slice(RAW_ID_PREFIX.length), normalizeAclSource(source));
    }

    return acls;
  };
