/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, SecurityServiceStart } from '@kbn/core/server';
import type { CoreScopedOlsService } from '@kbn/core-security-server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { AclObjectDecision } from '@kbn/ols';
import type { SpacesServiceSetup } from '@kbn/spaces-plugin/server';

import { ACTION_SAVED_OBJECT_TYPE } from '../constants/saved_objects';
import type { ConnectorAclReader } from './connector_acl_reader';

export interface ConnectorAccessContext {
  /** The request of the caller that the decision is for. */
  request: KibanaRequest;
  /** Core's security service. Object-level security is off when its `ols` delegate is `null`. */
  securityService?: { authz: Pick<SecurityServiceStart['authz'], 'ols'> };
  /** The space of the connectors, when it isn't the request's space. */
  spaceId?: string;
  /** The Spaces service, which knows the request's space. */
  spaces?: Pick<SpacesServiceSetup, 'getSpaceId'>;
  /** Reads the stored ACLs of connectors. */
  readConnectorAcls: ConnectorAclReader;
}

/**
 * Returns the request's object-level security (OLS) service, or `undefined` when OLS is disabled in
 * configuration or is not enforced for the request.
 */
export const getConnectorOls = ({
  request,
  securityService,
}: Pick<ConnectorAccessContext, 'request' | 'securityService'>):
  | CoreScopedOlsService
  | undefined => {
  const ols = securityService?.authz.ols?.asScoped(request);
  return ols?.enabled ? ols : undefined;
};

/** Returns the space of the connectors: the context space, else the request space, else default. */
export const getConnectorSpaceId = ({
  request,
  spaceId,
  spaces,
}: Pick<ConnectorAccessContext, 'request' | 'spaceId' | 'spaces'>): string =>
  spaceId ?? spaces?.getSpaceId(request) ?? DEFAULT_SPACE_ID;

/**
 * Decides the `execute` operation on stored connectors for the request's caller, from their ACLs.
 * A connector without a document is `not_found`. Feature privileges are not checked here. The
 * result is empty, without a read, when OLS is off or the list is empty.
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
  const decisions = await ols.authorizeObjectAccess({
    type: ACTION_SAVED_OBJECT_TYPE,
    spaceId,
    operation: 'execute',
    objects: existing.map((id) => ({ id, acl: acls.get(id) })),
  });

  return new Map(
    ids.map((id): [string, AclObjectDecision] => [
      id,
      acls.has(id) ? (decisions.get(id) ?? { status: 'not_found' }) : { status: 'not_found' },
    ])
  );
};
