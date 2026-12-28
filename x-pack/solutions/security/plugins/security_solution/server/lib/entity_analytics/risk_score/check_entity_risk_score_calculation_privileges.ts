/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, KibanaRequest, Logger, SavedObjectsClientContract } from '@kbn/core/server';
import {
  getLatestEntityIndexPattern,
  getLegacySecurityLatestEntityIndexPattern,
} from '@kbn/entity-store/common';
import { checkEntityStoreIndexPrivileges, resolveLatestEntitiesIndexName } from '@kbn/entity-store/server';
import type { SecurityPluginStart } from '@kbn/security-plugin/server';
import { RISK_ENGINE_REQUIRED_ES_INDEX_PRIVILEGES } from '../../../../common/entity_analytics/risk_engine';
import { getAlertsIndex } from '../../../../common/entity_analytics/utils';
import { getConfiguration } from './configuration/saved_object_configuration';
import { checkAndFormatPrivileges } from '../utils/check_and_format_privileges';
import { getRiskInputsIndex } from './get_risk_inputs_index';

export const MISSING_INDEX_PRIVILEGES_MESSAGE =
  'You do not have the index privileges required to calculate risk scores.';

/**
 * Whether the request user holds the index privileges `recalculateEntityRiskScore` needs, since
 * it runs as that user:
 * - alerts index: `read` to search, `view_index_metadata` for the `indices.exists` check
 * - risk score index: `read`, `write`
 * - entity store: `read`, `write`, plus `view_index_metadata` on the latest index, which the
 *   `indices.exists` check in `bulkUpdateEntity` needs. That check targets one concrete index —
 *   whichever of the neutral or the legacy Security-scoped name physically exists — so the metadata
 *   privilege is required on that name, resolved the same way the entity store resolves where to write.
 *
 * The alerts index is resolved like the calculation does (engine config data view, else the
 * space's default alerts index).
 */
export const checkEntityRiskScoreCalculationPrivileges = async ({
  request,
  security,
  namespace,
  soClient,
  esClient,
  logger,
}: {
  request: KibanaRequest;
  security: SecurityPluginStart;
  namespace: string;
  soClient: SavedObjectsClientContract;
  /** The requesting user's client: the targeted index is resolved as that user, like the calculation. */
  esClient: ElasticsearchClient;
  logger: Logger;
}): Promise<boolean> => {
  // The index the calculation will actually target. Resolved by existence (the entity store's own
  // selector), NOT by which name the user was granted on: the two can differ, and view_index_metadata
  // must be checked on the one that will be HEADed.
  const targetedLatest = await resolveLatestEntitiesIndexName(esClient, namespace);
  const engineConfig = await getConfiguration({ savedObjectsClient: soClient, logger, namespace });
  const { index: alertsIndex } = engineConfig
    ? await getRiskInputsIndex({ dataViewId: engineConfig.dataViewId, logger, soClient })
    : { index: getAlertsIndex(namespace) };

  // Wildcards and exclusions are filtered by Elasticsearch to what the user can see; only
  // concrete names are rejected when unauthorized.
  const alertsIndexPrivileges = Object.fromEntries(
    alertsIndex
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name && !name.startsWith('-') && !name.includes('*'))
      .map((name) => [name, ['read', 'view_index_metadata']])
  );

  const neutralLatest = getLatestEntityIndexPattern(namespace);
  const legacyLatest = getLegacySecurityLatestEntityIndexPattern(namespace);

  const [indexPrivileges, entityStorePrivileges, latestMetadataPrivileges] = await Promise.all([
    checkAndFormatPrivileges({
      request,
      security,
      privilegesToCheck: {
        elasticsearch: {
          cluster: [],
          index: {
            ...alertsIndexPrivileges,
            ...RISK_ENGINE_REQUIRED_ES_INDEX_PRIVILEGES,
          },
        },
      },
    }),
    checkEntityStoreIndexPrivileges({ request, security, spaceId: namespace }),
    // Both names in one request: only the one that read/write passed on is read below.
    checkAndFormatPrivileges({
      request,
      security,
      privilegesToCheck: {
        elasticsearch: {
          cluster: [],
          index: {
            [neutralLatest]: ['view_index_metadata'],
            [legacyLatest]: ['view_index_metadata'],
          },
        },
      },
    }),
  ]);

  const canViewEntityStoreMetadata =
    latestMetadataPrivileges.privileges.elasticsearch.index?.[targetedLatest]?.view_index_metadata ===
    true;

  return Boolean(
    indexPrivileges.has_all_required &&
    canViewEntityStoreMetadata &&
    entityStorePrivileges.has_read_permissions &&
    entityStorePrivileges.has_write_permissions
  );
};
