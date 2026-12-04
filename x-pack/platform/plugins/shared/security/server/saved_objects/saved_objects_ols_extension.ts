/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';

import type { ISavedObjectsOlsExtension, OlsObject } from '@kbn/core/server';
import { getOlsObjectKey, SavedObjectsErrorHelpers } from '@kbn/core/server';
import { SavedObjectsUtils } from '@kbn/core-saved-objects-utils-server';
import { AclChangeError, type AclObjectDecision } from '@kbn/ols';
import type { AuditLogger } from '@kbn/security-plugin-types-server';

import { runInAuditScope } from '../authorization/ols/audit';
import type { ScopedOlsServiceContract } from '../authorization/ols/scoped_ols_service';

/**
 * Saved Objects OLS extension, built on the request's object-level security service. When object-level
 * security is disabled by configuration, the service allows every object and adds no filters, while
 * Core keeps preserving stored ACLs.
 */
export class SavedObjectsOlsExtension implements ISavedObjectsOlsExtension {
  constructor(
    private readonly olsService: ScopedOlsServiceContract,
    private readonly auditLogger: AuditLogger
  ) {}

  /** Whether OLS is enforced for this request: `false` only while it is disabled by configuration. */
  public get enabled() {
    return this.olsService.isEnabled();
  }

  public async getReadFilters({ namespacesByType }: { namespacesByType: Map<string, string[]> }) {
    const filters = new Map<string, estypes.QueryDslQueryContainer>();
    for (const [type, namespaces] of namespacesByType) {
      const filter = await this.olsService.getReadFilter({ type, spaceIds: namespaces });
      if (filter) {
        filters.set(type, filter);
      }
    }
    return filters;
  }

  public async authorizeObjects({
    operation,
    namespace,
    objects,
  }: {
    operation: string;
    namespace?: string;
    objects: OlsObject[];
  }) {
    const spaceId = SavedObjectsUtils.namespaceIdToString(namespace);
    const decisions = new Map<string, AclObjectDecision>();
    for (const type of new Set(objects.map((object) => object.type))) {
      const typeDecisions = await this.olsService.authorizeObjectAccess({
        type,
        spaceId,
        operation,
        objects: objects.filter((object) => object.type === type),
      });
      typeDecisions.forEach((decision, id) => decisions.set(getOlsObjectKey(type, id), decision));
    }
    return decisions;
  }

  public async getInitialAcl({
    type,
    id,
    namespace,
    requested,
  }: Parameters<ISavedObjectsOlsExtension['getInitialAcl']>[0]) {
    try {
      return await this.olsService.prepareInitialAcl({
        type,
        id,
        spaceId: SavedObjectsUtils.namespaceIdToString(namespace),
        requested,
      });
    } catch (error) {
      throw toSavedObjectsError(error, type);
    }
  }

  public async authorizeAclChange({
    type,
    id,
    namespace,
    current,
    change,
  }: Parameters<ISavedObjectsOlsExtension['authorizeAclChange']>[0]) {
    try {
      const { next, warnings, auditEvents } = await this.olsService.authorizeChange({
        type,
        id,
        spaceId: SavedObjectsUtils.namespaceIdToString(namespace),
        acl: current,
        change,
      });
      // Core calls `commitAudit` once the change is stored, so a failed write logs no change.
      const commitAudit = () => auditEvents.forEach((event) => this.auditLogger.log(event));
      return { next, warnings, commitAudit };
    } catch (error) {
      throw toSavedObjectsError(error, type, id);
    }
  }

  public async runInAuditScope<T>(operation: () => Promise<T>) {
    return await runInAuditScope(operation);
  }
}

const toSavedObjectsError = (error: Error, type: string, id?: string) => {
  if (!(error instanceof AclChangeError)) {
    return error;
  }

  switch (error.code) {
    case 'forbidden':
      return SavedObjectsErrorHelpers.decorateForbiddenError(error);
    case 'not_found':
      return SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
    case 'conflict':
      return id
        ? SavedObjectsErrorHelpers.createConflictError(type, id, error.message)
        : SavedObjectsErrorHelpers.decorateConflictError(error);
    default:
      return SavedObjectsErrorHelpers.createBadRequestError(error.message);
  }
};
