/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { groupBy, intersection, partition, xor } from 'lodash';
import type {
  SavedObject,
  SavedObjectErrorResult,
  SavedObjectsBulkCreateObject,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import { isSavedObjectErrorResult } from '@kbn/core/server';

import type { LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE } from '../../../common/constants';
import { ALL_SPACES_ID, PACKAGE_POLICY_SAVED_OBJECT_TYPE } from '../../../common/constants';
import type { PackagePolicySOAttributes } from '../../types';
import { appContextService } from '../app_context';

// `:prev` snapshots must live in the same spaces as their package policy, which can differ from the
// current request space, so they are read and written with a client that is not scoped to a space.

type PackagePolicySavedObjectType =
  | typeof PACKAGE_POLICY_SAVED_OBJECT_TYPE
  | typeof LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE;

const getClient = (): SavedObjectsClientContract =>
  appContextService.getInternalUserSOClientWithoutSpaceExtension();

export const getPrevRevisionId = (packagePolicyId: string): string => `${packagePolicyId}:prev`;

// A namespace in which an object with these namespaces can be addressed.
const getAddressableNamespace = (namespaces: readonly string[] = []): string | undefined =>
  namespaces.length === 0 || namespaces.includes(ALL_SPACES_ID) ? undefined : namespaces[0];

const getNamespaceKey = (namespaces?: readonly string[]): string =>
  getAddressableNamespace(namespaces) ?? '';

const formatErrors = (results: readonly SavedObjectErrorResult[]): string =>
  results.map(({ id, error }) => `${id}: ${error.message}`).join(', ');

// Package policy ids may contain `:`, so an ordinary package policy can have a `<id>:prev` id. Only snapshots,
// which are never the latest revision, may be changed through these helpers.
const isPrevRevision = ({ attributes }: SavedObject<PackagePolicySOAttributes>): boolean =>
  attributes.latest_revision === false;

// Returns the saved objects with the `:prev` ids of the given package policies, across all spaces, by package policy id.
const getSavedObjectsWithPrevRevisionIds = async (
  savedObjectType: PackagePolicySavedObjectType,
  packagePolicyIds: readonly string[]
): Promise<Map<string, SavedObject<PackagePolicySOAttributes>>> => {
  const result = new Map<string, SavedObject<PackagePolicySOAttributes>>();
  if (packagePolicyIds.length === 0) {
    return result;
  }
  const isSpaceAware = savedObjectType === PACKAGE_POLICY_SAVED_OBJECT_TYPE;
  const { saved_objects: savedObjects } = await getClient().bulkGet<PackagePolicySOAttributes>(
    packagePolicyIds.map((id) => ({
      id: getPrevRevisionId(id),
      type: savedObjectType,
      ...(isSpaceAware ? { namespaces: [ALL_SPACES_ID] } : {}),
    }))
  );
  savedObjects.forEach((so, index) => {
    if (!isSavedObjectErrorResult(so)) {
      result.set(packagePolicyIds[index], so);
      return;
    }
    if (so.error.statusCode !== 404) {
      throw new Error(`Failed to get ${so.id}: ${so.error.message}`);
    }
  });
  return result;
};

/**
 * Returns the existing `:prev` snapshots of the given package policies, across all spaces, by package policy id.
 */
export const getPrevRevisions = async (
  savedObjectType: PackagePolicySavedObjectType,
  packagePolicyIds: readonly string[]
): Promise<Map<string, SavedObject<PackagePolicySOAttributes>>> => {
  const savedObjects = await getSavedObjectsWithPrevRevisionIds(savedObjectType, packagePolicyIds);
  return new Map([...savedObjects].filter(([, so]) => isPrevRevision(so)));
};

const deleteSavedObjects = async (
  savedObjectType: PackagePolicySavedObjectType,
  savedObjects: ReadonlyArray<Pick<SavedObject, 'id' | 'namespaces'>>
): Promise<Array<{ id: string; error: Error }>> => {
  const errors: Array<{ id: string; error: Error }> = [];
  const groups = groupBy(savedObjects, ({ namespaces }) => getNamespaceKey(namespaces));
  for (const group of Object.values(groups)) {
    const { statuses } = await getClient().bulkDelete(
      group.map(({ id }) => ({ id, type: savedObjectType })),
      {
        force: true, // delete from every space the object is in
        namespace: getAddressableNamespace(group[0].namespaces),
      }
    );
    statuses.forEach(({ id, success, error }) => {
      if (!success && error && error.statusCode !== 404) {
        errors.push({ id, error: new Error(error.message) });
      }
    });
  }
  return errors;
};

/**
 * Saves `:prev` snapshots of the given package policies, in the same spaces as the package policies.
 * Replaces existing snapshots, wherever they are. Never replaces a saved object that is not a snapshot.
 */
export const writePrevRevisions = async (
  savedObjectType: PackagePolicySavedObjectType,
  currentPackagePolicySOs: ReadonlyArray<SavedObject<PackagePolicySOAttributes>>
): Promise<void> => {
  if (currentPackagePolicySOs.length === 0) {
    return;
  }
  const isSpaceAware = savedObjectType === PACKAGE_POLICY_SAVED_OBJECT_TYPE;
  const existing = await getSavedObjectsWithPrevRevisionIds(
    savedObjectType,
    currentPackagePolicySOs.map(({ id }) => id)
  );

  const [conflicting, toSnapshot] = partition(currentPackagePolicySOs, ({ id }) => {
    const existingSO = existing.get(id);
    return existingSO !== undefined && !isPrevRevision(existingSO);
  });
  if (conflicting.length > 0) {
    appContextService
      .getLogger()
      .warn(
        `Not saving previous revisions of package policies [${conflicting
          .map(({ id }) => id)
          .join(', ')}]: their previous revision id is used by another package policy`
      );
  }
  if (toSnapshot.length === 0) {
    return;
  }

  // A snapshot that is in none of the package policy's spaces cannot be overwritten: delete it first.
  const toDelete = isSpaceAware
    ? toSnapshot.flatMap(({ id, namespaces = [] }) => {
        const existingSO = existing.get(id);
        return existingSO && intersection(existingSO.namespaces ?? [], namespaces).length === 0
          ? [existingSO]
          : [];
      })
    : [];
  const deleteErrors = await deleteSavedObjects(savedObjectType, toDelete);
  if (deleteErrors.length > 0) {
    throw new Error(
      `Failed to delete previous package policy revisions: ${deleteErrors
        .map(({ id, error }) => `${id}: ${error.message}`)
        .join(', ')}`
    );
  }

  const { saved_objects: created } = await getClient().bulkCreate<PackagePolicySOAttributes>(
    toSnapshot.map(
      ({
        id,
        attributes,
        references,
        namespaces,
      }): SavedObjectsBulkCreateObject<PackagePolicySOAttributes> => ({
        type: savedObjectType,
        id: getPrevRevisionId(id),
        attributes: { ...attributes, latest_revision: false },
        references,
        ...(isSpaceAware && namespaces?.length ? { initialNamespaces: namespaces } : {}),
      })
    ),
    { overwrite: true }
  );
  const createErrors = created.filter(isSavedObjectErrorResult);
  if (createErrors.length > 0) {
    throw new Error(
      `Failed to save previous package policy revisions: ${formatErrors(createErrors)}`
    );
  }
};

/**
 * Moves the `:prev` snapshots of the given package policies to the spaces of their package policy.
 */
export const syncPrevRevisionSpaces = async (
  packagePolicyIds: readonly string[]
): Promise<void> => {
  if (packagePolicyIds.length === 0) {
    return;
  }
  const prevRevisions = await getPrevRevisions(PACKAGE_POLICY_SAVED_OBJECT_TYPE, packagePolicyIds);
  if (prevRevisions.size === 0) {
    return;
  }

  const client = getClient();
  const { saved_objects: packagePolicies } = await client.bulkGet<PackagePolicySOAttributes>(
    [...prevRevisions.keys()].map((id) => ({
      id,
      type: PACKAGE_POLICY_SAVED_OBJECT_TYPE,
      namespaces: [ALL_SPACES_ID],
    }))
  );

  const updates = packagePolicies.flatMap((packagePolicy) => {
    if (isSavedObjectErrorResult(packagePolicy)) {
      return [];
    }
    const { id, namespaces = [] } = packagePolicy;
    const prevRevision = prevRevisions.get(id);
    if (!prevRevision) {
      return [];
    }
    const prevNamespaces = prevRevision.namespaces ?? [];
    if (xor(prevNamespaces, namespaces).length === 0) {
      return [];
    }
    return [
      {
        id: prevRevision.id,
        namespace: getAddressableNamespace(prevNamespaces),
        spacesToAdd: namespaces.filter((space) => !prevNamespaces.includes(space)),
        spacesToRemove: prevNamespaces.filter((space) => !namespaces.includes(space)),
      },
    ];
  });

  const groups = groupBy(updates, ({ namespace, spacesToAdd, spacesToRemove }) =>
    JSON.stringify([namespace ?? '', spacesToAdd, spacesToRemove])
  );
  for (const group of Object.values(groups)) {
    const [{ namespace, spacesToAdd, spacesToRemove }] = group;
    const { objects } = await client.updateObjectsSpaces(
      group.map(({ id }) => ({ id, type: PACKAGE_POLICY_SAVED_OBJECT_TYPE })),
      spacesToAdd,
      spacesToRemove,
      { refresh: 'wait_for', namespace }
    );
    objects.forEach(({ id, error }) => {
      if (error && error.statusCode !== 404) {
        throw new Error(`Failed to update spaces of ${id}: ${error.message}`);
      }
    });
  }
};

/**
 * Deletes the `:prev` snapshots of the given package policies, from every space. Errors are logged, not thrown.
 */
export const deletePrevRevisions = async (
  savedObjectType: PackagePolicySavedObjectType,
  packagePolicyIds: readonly string[]
): Promise<void> => {
  const logger = appContextService.getLogger();
  try {
    const prevRevisions = await getPrevRevisions(savedObjectType, packagePolicyIds);
    if (prevRevisions.size === 0) {
      return;
    }
    const errors = await deleteSavedObjects(savedObjectType, [...prevRevisions.values()]);
    errors.forEach(({ id, error }) =>
      logger.error(`Error deleting previous package policy revision ${id}: ${error.message}`)
    );
  } catch (error) {
    logger.error(`Error deleting previous package policy revisions: ${error}`);
  }
};
