/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';

import type { ISavedObjectsOlsExtension, Logger, OlsObject } from '@kbn/core/server';
import { getOlsObjectKey, SavedObjectsErrorHelpers } from '@kbn/core/server';
import { SavedObjectsUtils } from '@kbn/core-saved-objects-utils-server';
import { AclChangeError, type AclObjectDecision } from '@kbn/ols';
import type { AuditLogger } from '@kbn/security-plugin-types-server';

import { accessChangeWithUnknownOutcome } from '../authorization/ols/audit';
import type { ScopedOlsServiceContract } from '../authorization/ols/scoped_ols_service';

type OlsExtensionParams<K extends keyof ISavedObjectsOlsExtension> =
  ISavedObjectsOlsExtension[K] extends (params: infer P) => unknown ? P : never;

/**
 * The Saved Objects extension for object-level security (OLS). It adapts the request's OLS
 * service to the contract that the Saved Objects repository calls: it turns namespaces into space
 * IDs, groups objects by type, and turns refused ACL requests into Saved Objects errors.
 */
export class SavedObjectsOlsExtension implements ISavedObjectsOlsExtension {
  /**
   * @param olsService The OLS service of the request.
   * @param auditLogger The audit logger of the request, for the events of an ACL change.
   * @param logger Logs a failure to write the events of a stored ACL change.
   */
  constructor(
    private readonly olsService: ScopedOlsServiceContract,
    private readonly auditLogger: AuditLogger,
    private readonly logger: Logger
  ) {}

  /**
   * {@inheritDoc ISavedObjectsOlsExtension.enabled}
   *
   * It is `false` while OLS is disabled in configuration, or while the license says that security
   * is disabled in Elasticsearch.
   */
  public get enabled() {
    return this.olsService.isEnabled();
  }

  /** {@inheritDoc ISavedObjectsOlsExtension.getReadFilters} */
  public async getReadFilters({ namespacesByType }: OlsExtensionParams<'getReadFilters'>) {
    const filters = new Map<string, estypes.QueryDslQueryContainer>();
    for (const [type, spaceIds] of namespacesByType) {
      const filter = await this.olsService.getReadFilter({ type, spaceIds });
      // The service returns no clause only for a type it does not enforce. Core fails the request
      // when an enforced type has none.
      if (filter) {
        filters.set(type, filter);
      }
    }
    return filters;
  }

  /**
   * {@inheritDoc ISavedObjectsOlsExtension.authorizeObjects}
   *
   * The service holds its audit events in the audit scope, so the repository writes them after the
   * events of the security extension.
   */
  public async authorizeObjects({
    operation,
    namespace,
    objects,
    auditScope,
  }: OlsExtensionParams<'authorizeObjects'>) {
    const spaceId = SavedObjectsUtils.namespaceIdToString(namespace);
    const decisions = new Map<string, AclObjectDecision>();
    for (const [type, typeObjects] of groupByType(objects)) {
      const typeDecisions = await this.olsService.authorizeObjectAccess(
        { type, spaceId, operation, objects: typeObjects },
        { auditScope }
      );
      for (const [id, decision] of typeDecisions) {
        decisions.set(getOlsObjectKey(type, id), decision);
      }
    }
    return decisions;
  }

  /** {@inheritDoc ISavedObjectsOlsExtension.getInitialAcl} */
  public async getInitialAcl({
    type,
    id,
    namespace,
    requested,
  }: OlsExtensionParams<'getInitialAcl'>) {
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

  /** {@inheritDoc ISavedObjectsOlsExtension.authorizeAclChange} */
  public async authorizeAclChange({
    type,
    id,
    namespace,
    name,
    current,
    change,
  }: OlsExtensionParams<'authorizeAclChange'>) {
    let authorized;
    try {
      authorized = await this.olsService.authorizeChange({
        type,
        id,
        name,
        spaceId: SavedObjectsUtils.namespaceIdToString(namespace),
        acl: current,
        change,
      });
    } catch (error) {
      throw toSavedObjectsError(error, type, id);
    }

    const { next, warnings, auditEvents } = authorized;
    return {
      next,
      warnings,
      // Core calls it once the change is stored, so a change that fails to store logs nothing, or
      // with `unknown` when the reply of the write was lost. The write was sent by then, so a
      // failure to log must not fail the request.
      commitAudit: (outcome: 'success' | 'unknown' = 'success') => {
        try {
          for (const event of auditEvents) {
            this.auditLogger.log(
              outcome === 'unknown' ? accessChangeWithUnknownOutcome(event) : event
            );
          }
        } catch (error) {
          this.logger.error(
            `Failed to write the audit events of an access change: ${error.message}`
          );
        }
      },
    };
  }
}

/**
 * Groups objects by type, so the service decides each type once.
 *
 * @param objects The objects to group.
 * @returns The objects of each type, in the order each type first appears.
 */
const groupByType = (objects: OlsObject[]) => {
  const objectsByType = new Map<string, OlsObject[]>();
  for (const object of objects) {
    const typeObjects = objectsByType.get(object.type);
    if (typeObjects) {
      typeObjects.push(object);
    } else {
      objectsByType.set(object.type, [object]);
    }
  }
  return objectsByType;
};

/**
 * Turns an ACL request that the service refused into the matching Saved Objects error.
 *
 * @param error The error the service threw.
 * @param type The object type.
 * @param id The object ID, when the object exists.
 * @returns The Saved Objects error, or `error` unchanged when it is not an {@link AclChangeError}.
 */
const toSavedObjectsError = (error: Error, type: string, id?: string) => {
  if (!(error instanceof AclChangeError)) {
    return error;
  }

  switch (error.code) {
    case 'not_found':
      return SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
    case 'forbidden':
      return SavedObjectsErrorHelpers.decorateForbiddenError(error);
    case 'conflict':
      return SavedObjectsErrorHelpers.decorateConflictError(error);
    default:
      return SavedObjectsErrorHelpers.createBadRequestError(error.message);
  }
};
