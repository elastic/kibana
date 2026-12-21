/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { KibanaRequest, SecurityServiceStart } from '@kbn/core/server';
import type { CoreScopedOlsService } from '@kbn/core-security-server';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { AclObjectDecision } from '@kbn/ols';
import type { SpacesServiceSetup } from '@kbn/spaces-plugin/server';

import { ACTION_SAVED_OBJECT_TYPE } from '../constants/saved_objects';
import type { ConnectorAclReader } from './connector_acl_reader';

/**
 * What the connector access checks need from the Actions client context.
 */
export interface ConnectorAccessContext {
  /** The request of the caller that the check decides for. */
  request: KibanaRequest;
  /** Core's security service. Object-level security is off when its `ols` delegate is `null`. */
  securityService?: { authz: Pick<SecurityServiceStart['authz'], 'ols'> };
  /** The space of the connectors, when it is not the request's space. */
  spaceId?: string;
  /** The Spaces service, which knows the request's space. */
  spaces?: Pick<SpacesServiceSetup, 'getSpaceId'>;
  /** Reads the stored ACLs of connectors. */
  readConnectorAcls: ConnectorAclReader;
}

/**
 * Returns the scoped OLS service, or undefined when OLS is off or not enforced for the request.
 */
export const getConnectorOls = ({
  request,
  securityService,
}: Pick<ConnectorAccessContext, 'request' | 'securityService'>):
  | CoreScopedOlsService
  | undefined => {
  // Object-level security is disabled in configuration when Core provides no OLS service, and it
  // isn't enforced for the request when Elasticsearch security is disabled.
  const ols = securityService?.authz.ols?.asScoped(request);
  return ols?.enabled ? ols : undefined;
};

/**
 * Returns the space of the connectors: the context space, else the request space, else default.
 */
export const getConnectorSpaceId = ({
  request,
  spaceId,
  spaces,
}: Pick<ConnectorAccessContext, 'request' | 'spaceId' | 'spaces'>): string =>
  spaceId ?? spaces?.getSpaceId(request) ?? DEFAULT_SPACE_ID;

/**
 * Decides `execute` for stored connectors. A connector without a document is `not_found`.
 * The map is empty when OLS is off or not enforced, or when there are no IDs.
 */
export const authorizeConnectorsExecute = async (
  context: ConnectorAccessContext,
  { ids }: { ids: string[] }
): Promise<Map<string, AclObjectDecision>> => {
  const ols = getConnectorOls(context);
  if (!ols || ids.length === 0) {
    return new Map();
  }

  const spaceId = getConnectorSpaceId(context);
  const acls = await context.readConnectorAcls({ spaceId, ids });

  const existing = ids.filter((id) => acls.has(id));
  const decisions = new Map<string, AclObjectDecision>(
    ids.filter((id) => !acls.has(id)).map((id) => [id, { status: 'not_found' }])
  );
  if (existing.length > 0) {
    const decided = await ols.authorizeObjectAccess({
      type: ACTION_SAVED_OBJECT_TYPE,
      spaceId,
      operation: 'execute',
      objects: existing.map((id) => ({ id, acl: acls.get(id) })),
    });
    decided.forEach((decision, id) => decisions.set(id, decision));
  }
  return decisions;
};

/**
 * Throws a not found error (404) or a forbidden error (403) on the first denied connector.
 */
export const ensureConnectorsExecutable = async (
  context: ConnectorAccessContext,
  params: { ids: string[] }
): Promise<void> => {
  const decisions = await authorizeConnectorsExecute(context, params);
  for (const [id, decision] of decisions) {
    if (decision.status === 'not_found') {
      throw SavedObjectsErrorHelpers.createGenericNotFoundError(ACTION_SAVED_OBJECT_TYPE, id);
    }
    if (decision.status === 'forbidden') {
      throw Boom.forbidden(
        `Unable to execute ${ACTION_SAVED_OBJECT_TYPE}: missing "execute" access`
      );
    }
  }
};
