/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';

import type { AuthMode } from '@kbn/connector-specs';
import type { StoredAcl } from '@kbn/ols';
import type { KibanaRequest, SecurityServiceStart } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { SpacesServiceSetup } from '@kbn/spaces-plugin/server';

import { ACTION_SAVED_OBJECT_TYPE } from '../constants/saved_objects';

/**
 * Connector operations that object-level security decides beyond viewing, which the Saved Objects
 * repository already enforces on every connector read.
 */
export type ConnectorOperation = 'execute' | 'edit' | 'delete';

export interface ConnectorAccessContext {
  /** The request of the caller that the decision is made for. */
  request: KibanaRequest;
  /** Core's security service. Object-level security is off when its `ols` delegate is `null`. */
  securityService?: { authz: Pick<SecurityServiceStart['authz'], 'ols'> };
  /** The space of the connector, when it is not the request's space. */
  spaceId?: string;
  /** The Spaces service, which knows the request's space. */
  spaces?: Pick<SpacesServiceSetup, 'getSpaceId'>;
}

/**
 * A stored connector as a Saved Objects read returns it. Only `id`, `acl` and the display
 * `attributes.name` (for audit events) are used. No other attribute is sent to OLS.
 */
export interface StoredConnectorRef {
  id: string;
  acl?: StoredAcl;
  attributes?: { name?: string };
}

export const getConnectorSpaceId = ({ spaceId, spaces, request }: ConnectorAccessContext): string =>
  spaceId ?? spaces?.getSpaceId(request) ?? DEFAULT_SPACE_ID;

/**
 * Returns the request's object-level security (OLS) service, or `undefined` when OLS is disabled.
 */
export const getConnectorOls = (context: ConnectorAccessContext) =>
  context.securityService?.authz.ols?.asScoped(context.request);

/**
 * Throws unless the caller can perform the operation on every stored connector, with one decision
 * for all of them. A connector the caller cannot view is reported as missing (404), and a visible
 * connector without enough access as forbidden (403). Call it before the first side effect.
 */
export const ensureConnectorsOperation = async (
  context: ConnectorAccessContext,
  { connectors, operation }: { connectors: StoredConnectorRef[]; operation: ConnectorOperation }
): Promise<void> => {
  if (connectors.length === 0) {
    return;
  }

  const ols = getConnectorOls(context);
  if (!ols) {
    return;
  }

  const decisions = await ols.authorizeObjectAccess({
    type: ACTION_SAVED_OBJECT_TYPE,
    spaceId: getConnectorSpaceId(context),
    operation,
    objects: connectors.map(({ id, acl, attributes }) => ({
      id,
      acl,
      ...(attributes?.name !== undefined && { name: attributes.name }),
    })),
  });

  for (const { id } of connectors) {
    const decision = decisions.get(id);
    if (decision?.status === 'not_found') {
      throw SavedObjectsErrorHelpers.createGenericNotFoundError(ACTION_SAVED_OBJECT_TYPE, id);
    }
    if (decision?.status === 'forbidden') {
      throw Boom.forbidden(`Unable to ${operation} connector: missing "${operation}" permission`);
    }
  }
};

/**
 * Throws unless the caller can perform the operation on a stored connector. Errors are the same as
 * for {@link ensureConnectorsOperation}.
 */
export const ensureConnectorOperation = async (
  context: ConnectorAccessContext,
  { connector, operation }: { connector: StoredConnectorRef; operation: ConnectorOperation }
): Promise<void> => ensureConnectorsOperation(context, { connectors: [connector], operation });

/**
 * Returns the operation an OAuth flow needs. A per-user flow acts for the caller only, so running
 * the connector is enough. A shared flow changes credentials that everyone uses, so it needs edit.
 */
export const operationForAuthMode = (authMode?: AuthMode): ConnectorOperation =>
  authMode === 'per-user' ? 'execute' : 'edit';
