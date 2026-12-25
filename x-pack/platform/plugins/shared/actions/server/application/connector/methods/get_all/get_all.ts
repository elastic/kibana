/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Get all actions with in-memory connectors
 */
import type * as estypes from '@elastic/elasticsearch/lib/api/types';
import type { StoredAcl } from '@kbn/ols';
import type { AuditLogger } from '@kbn/security-plugin-types-server';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { omit } from 'lodash';
import type { ActionTypeRegistry } from '../../../../action_type_registry';
import type { InMemoryConnector } from '../../../..';
import type { SavedObjectClientForFind } from '../../../../data/connector/types/params';
import { connectorWithExtraFindDataSchema } from '../../schemas';
import { findConnectorsSo, searchConnectorsSo } from '../../../../data/connector';
import type { GetAllParams, InjectExtraFindDataParams } from './types';
import { ConnectorAuditAction, connectorAuditEvent } from '../../../../lib/audit_events';
import {
  connectorFromSavedObject,
  isConnectorDeprecated,
  isSandboxCapableConnector,
} from '../../lib';
import { getAuthMode } from '../../lib/get_auth_mode';
import type { ConnectorWithAcl, ConnectorWithExtraFindData } from '../../types';
import { hasInboundEventIdentityAttributes } from '../../../../inbound/event_identity';
import { attachInboundEventsEnabled } from '../../../../inbound/inbound_events_enabled';
import { attachOutboundActionsEnabled } from '../../../../lib/outbound_actions_enabled';
import type { GetAllUnsecuredParams } from './types/params';

interface GetAllHelperOpts {
  auditLogger?: AuditLogger;
  esClient: ElasticsearchClient;
  inMemoryConnectors: InMemoryConnector[];
  kibanaIndices: string[];
  logger: Logger;
  namespace?: string;
  savedObjectsClient: SavedObjectClientForFind;
  connectorTypeRegistry: ActionTypeRegistry;
  sandboxCapableOnly?: boolean;
}

interface GetAllHelperResult {
  connectors: ConnectorWithExtraFindData[];
  /** ACLs of the stored connectors, by connector ID. */
  acls: Map<string, StoredAcl>;
}

export async function getAll({
  context,
  includeSystemActions = false,
  sandboxCapableOnly = false,
}: GetAllParams): Promise<ConnectorWithExtraFindData[]> {
  try {
    await context.authorization.ensureAuthorized({ operation: 'get' });
  } catch (error) {
    context.auditLogger?.log(
      connectorAuditEvent({
        action: ConnectorAuditAction.FIND,
        error,
      })
    );
    throw error;
  }

  const { connectors } = await getAllHelper({
    auditLogger: context.auditLogger,
    esClient: context.scopedClusterClient.asInternalUser,
    inMemoryConnectors: includeSystemActions
      ? context.inMemoryConnectors
      : context.inMemoryConnectors.filter((connector) => !connector.isSystemAction),
    kibanaIndices: context.kibanaIndices,
    logger: context.logger,
    savedObjectsClient: context.unsecuredSavedObjectsClient,
    connectorTypeRegistry: context.actionTypeRegistry,
    sandboxCapableOnly,
  });
  return connectors;
}

export async function getAllUnsecured(
  params: GetAllUnsecuredParams
): Promise<ConnectorWithExtraFindData[]> {
  const { connectors } = await getAllUnsecuredHelper(params);
  return connectors;
}

/**
 * Lists the connectors of a space whatever any caller can view, each with the ACL of its Saved
 * Object, so that a system caller can apply object-level security for a request itself.
 */
export async function getAllUnsecuredWithAcl(
  params: GetAllUnsecuredParams
): Promise<ConnectorWithAcl[]> {
  const { connectors, acls } = await getAllUnsecuredHelper(params);
  return connectors.map((connector) => ({ connector, acl: acls.get(connector.id) }));
}

async function getAllUnsecuredHelper({
  esClient,
  inMemoryConnectors,
  internalSavedObjectsRepository,
  kibanaIndices,
  logger,
  spaceId,
  connectorTypeRegistry,
}: GetAllUnsecuredParams): Promise<GetAllHelperResult> {
  const isUnsetOrDefaultSpace = !spaceId || spaceId === 'default';
  const namespace = isUnsetOrDefaultSpace ? undefined : spaceId;

  return await getAllHelper({
    esClient,
    // Unsecured execution does not currently support system actions so we filter them out
    inMemoryConnectors: inMemoryConnectors.filter((connector) => !connector.isSystemAction),
    kibanaIndices,
    logger,
    namespace,
    savedObjectsClient: internalSavedObjectsRepository,
    connectorTypeRegistry,
  });
}

async function getAllHelper({
  auditLogger,
  esClient,
  inMemoryConnectors,
  kibanaIndices,
  logger,
  namespace,
  savedObjectsClient,
  connectorTypeRegistry,
  sandboxCapableOnly = false,
}: GetAllHelperOpts): Promise<GetAllHelperResult> {
  const connectorIdsWithIdentity = new Set<string>();
  const acls = new Map<string, StoredAcl>();
  const connectorIdsWithEventsEnabled = new Set(
    inMemoryConnectors
      .filter((connector) => connector.isInboundEventsEnabled === true)
      .map((connector) => connector.id)
  );
  const savedObjectsActions = (
    await findConnectorsSo({ savedObjectsClient, namespace })
  ).saved_objects.map((rawAction) => {
    if (hasInboundEventIdentityAttributes(rawAction.attributes)) {
      connectorIdsWithIdentity.add(rawAction.id);
    }
    if (rawAction.acl) {
      acls.set(rawAction.id, rawAction.acl);
    }
    const connector = connectorFromSavedObject(
      rawAction,
      isConnectorDeprecated(rawAction.attributes),
      connectorTypeRegistry.isDeprecated(rawAction.attributes.actionTypeId)
    );
    return omit(connector, 'secrets');
  });

  if (auditLogger) {
    savedObjectsActions.forEach(({ id }) =>
      auditLogger.log(
        connectorAuditEvent({
          action: ConnectorAuditAction.FIND,
          savedObject: { type: 'action', id },
        })
      )
    );
  }

  const mergedResult = [
    ...savedObjectsActions.filter((connector) =>
      sandboxCapableOnly
        ? isSandboxCapableConnector({
            actionTypeId: connector.actionTypeId,
            specVersion: connector.specVersion,
            connectorId: connector.id,
            config: connector.config,
            actionTypeRegistry: connectorTypeRegistry,
            logger,
          })
        : true
    ),
    ...(await filterInferenceConnectors(esClient, inMemoryConnectors))
      // Capability uses the raw config and secrets, before exposeConfig hides the config.
      .filter((connector) =>
        sandboxCapableOnly
          ? isSandboxCapableConnector({
              actionTypeId: connector.actionTypeId,
              connectorId: connector.id,
              config: connector.config,
              secrets: connector.secrets,
              actionTypeRegistry: connectorTypeRegistry,
              logger,
            })
          : true
      )
      .map((connector) => {
        return {
          id: connector.id,
          actionTypeId: connector.actionTypeId,
          name: connector.name,
          isPreconfigured: connector.isPreconfigured,
          isDeprecated: isConnectorDeprecated(connector),
          isSystemAction: connector.isSystemAction,
          isConnectorTypeDeprecated: connectorTypeRegistry.isDeprecated(connector.actionTypeId),
          authMode: getAuthMode(connector.authMode),
          ...(connector.exposeConfig ? { config: connector.config } : {}),
        };
      }),
  ].sort((a, b) => a.name.localeCompare(b.name));

  const connectors = await injectExtraFindData({
    kibanaIndices,
    esClient,
    connectors: mergedResult,
  });

  validateConnectors(connectors, logger);

  return {
    connectors: attachOutboundActionsEnabled(
      attachInboundEventsEnabled({
        connectors,
        connectorIdsWithIdentity,
        connectorIdsWithEventsEnabled,
      }),
      new Map(inMemoryConnectors.map((connector) => [connector.id, connector.config]))
    ),
    acls,
  };
}

const validateConnectors = (connectors: ConnectorWithExtraFindData[], logger: Logger) => {
  connectors.forEach((connector) => {
    // Try to validate the connectors, but don't throw.
    try {
      connectorWithExtraFindDataSchema.validate(connector);
    } catch (e) {
      logger.warn(`Error validating connector: ${connector.id}, ${e}`);
    }
  });
};

export async function getAllSystemConnectors({
  context,
}: {
  context: GetAllParams['context'];
}): Promise<ConnectorWithExtraFindData[]> {
  try {
    await context.authorization.ensureAuthorized({ operation: 'get' });
  } catch (error) {
    context.auditLogger?.log(
      connectorAuditEvent({
        action: ConnectorAuditAction.FIND,
        error,
      })
    );

    throw error;
  }

  const systemConnectors = context.inMemoryConnectors.filter(
    (connector) => connector.isSystemAction
  );

  const transformedSystemConnectors = systemConnectors
    .map((systemConnector) => {
      return {
        id: systemConnector.id,
        actionTypeId: systemConnector.actionTypeId,
        name: systemConnector.name,
        isPreconfigured: systemConnector.isPreconfigured,
        isDeprecated: isConnectorDeprecated(systemConnector),
        isSystemAction: systemConnector.isSystemAction,
        isConnectorTypeDeprecated: context.actionTypeRegistry.isDeprecated(
          systemConnector.actionTypeId
        ),
        authMode: getAuthMode(systemConnector.authMode),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const connectors = await injectExtraFindData({
    kibanaIndices: context.kibanaIndices,
    esClient: context.scopedClusterClient.asInternalUser,
    connectors: transformedSystemConnectors,
  });

  validateConnectors(connectors, context.logger);

  return attachInboundEventsEnabled({
    connectors,
    connectorIdsWithIdentity: new Set(),
  });
}

async function injectExtraFindData({
  kibanaIndices,
  esClient,
  connectors,
}: InjectExtraFindDataParams): Promise<ConnectorWithExtraFindData[]> {
  const aggs: Record<string, estypes.AggregationsAggregationContainer> = {};
  for (const connector of connectors) {
    aggs[connector.id] = {
      filter: {
        bool: {
          must: {
            nested: {
              path: 'references',
              query: {
                bool: {
                  filter: {
                    bool: {
                      must: [
                        {
                          term: {
                            'references.id': connector.id,
                          },
                        },
                        {
                          term: {
                            'references.type': 'action',
                          },
                        },
                      ],
                    },
                  },
                },
              },
            },
          },
        },
      },
    };
  }

  const aggregationResult = await searchConnectorsSo({ esClient, kibanaIndices, aggs });

  return connectors.map((connector) => ({
    ...connector,
    // @ts-expect-error aggegation type is not specified
    referencedByCount: aggregationResult.aggregations[connector.id].doc_count,
  }));
}

/**
 * Filters out inference connectors that do not have an endpoint.
 * It requires a connector config in order to retrieve the inference id.
 *
 * @param esClient
 * @param connectors
 * @returns
 */
export async function filterInferenceConnectors(
  esClient: ElasticsearchClient,
  connectors: InMemoryConnector[]
): Promise<InMemoryConnector[]> {
  let result = connectors;

  if (result.some((connector) => connector.actionTypeId === '.inference')) {
    try {
      // Get all inference endpoints to filter out inference connector without endpoints
      const inferenceEndpoints = await esClient.inference.get();
      result = result.filter((connector) => {
        if (connector.actionTypeId !== '.inference') return true;

        const inferenceEndpoint = inferenceEndpoints.endpoints.find(
          (endpoint) => endpoint.inference_id === connector.config?.inferenceId
        );
        return inferenceEndpoint !== undefined;
      });
    } catch (e) {
      // If we can't get the inference endpoints, we just return all connectors
    }
  }

  return result;
}
