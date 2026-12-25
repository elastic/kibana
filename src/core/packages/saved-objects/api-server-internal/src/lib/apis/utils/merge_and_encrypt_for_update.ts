/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { cloneDeep, isPlainObject } from 'lodash';
import type { SavedObjectsTypeMappingDefinition } from '@kbn/core-saved-objects-server';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import type { IEncryptionHelper } from '../helpers';
import { mergeForUpdate } from './merge_for_update';

interface MergeAndEncryptForUpdateParams {
  encryptionHelper: IEncryptionHelper;
  type: string;
  id: string;
  /** The namespace (or namespaces) used to build the encryption descriptor of the object. */
  namespace: string | string[] | undefined;
  /** The attributes of the object as they are stored, migrated to the current version. */
  storedAttributes: Record<string, unknown>;
  /** The (NOT encrypted) attributes supplied to the update. */
  updatedAttributes: unknown;
  typeMappings: SavedObjectsTypeMappingDefinition;
  /** Whether the supplied attributes are merged into the stored ones, or replace them. */
  mergeAttributes: boolean;
}

/**
 * Returns the attributes to store for an update, with the encrypted attributes of encryptable types
 * encrypted.
 *
 * Encrypted attributes are bound to other attributes of the object (AAD). When the supplied
 * attributes are merged into the stored ones, they are therefore encrypted against the merged
 * attributes, not against the partial ones supplied to the update. The stored encrypted attributes
 * that the update does not replace are kept as they are stored if the merge does not change the
 * AAD. Otherwise they are decrypted first, and encrypted again together with the merged attributes.
 * If they cannot be decrypted, the update fails with a bad request error, and nothing is written:
 * provide every encrypted attribute, or set it to `null`, to update such an object. Any other error
 * also fails the update.
 */
export const mergeAndEncryptForUpdate = async ({
  encryptionHelper,
  type,
  id,
  namespace,
  storedAttributes,
  updatedAttributes,
  typeMappings,
  mergeAttributes,
}: MergeAndEncryptForUpdateParams): Promise<unknown> => {
  if (!mergeAttributes) {
    // the supplied attributes replace the stored ones as a whole, so they can be encrypted on their own
    return encryptionHelper.optionallyEncryptAttributes(type, id, namespace, updatedAttributes);
  }

  const encryptedAttributeNames = encryptionHelper.getEncryptedAttributes(type);
  const targetAttributes = { ...storedAttributes };
  let attributesToMerge = updatedAttributes;
  // supplied encrypted attributes, which replace the stored ones as a whole
  const suppliedEncryptedAttributes: Record<string, unknown> = {};

  if (encryptedAttributeNames.size > 0) {
    const suppliedAttributes = { ...(updatedAttributes as Record<string, unknown>) };

    // An encrypted attribute is stored as a single ciphertext, so a supplied one always replaces
    // the stored one as a whole. Drop the stored ciphertext, so that it is not decrypted, and keep
    // the supplied value out of the merge, so that the merge cannot change its structure.
    for (const attributeName of encryptedAttributeNames) {
      if (suppliedAttributes[attributeName] !== undefined) {
        suppliedEncryptedAttributes[attributeName] = suppliedAttributes[attributeName];
        delete suppliedAttributes[attributeName];
        delete targetAttributes[attributeName];
      }
    }

    // The merge writes into the nested attributes of its target in place. The stored encrypted
    // attributes are bound to the stored attributes, so those must stay as they are stored: give
    // the merge its own copy of every attribute that it writes into.
    for (const [attributeName, attributeValue] of Object.entries(suppliedAttributes)) {
      if (isPlainObject(attributeValue)) {
        targetAttributes[attributeName] = cloneDeep(targetAttributes[attributeName]);
      }
    }

    attributesToMerge = suppliedAttributes;
  }

  const mergedAttributes = mergeForUpdate({
    targetAttributes,
    updatedAttributes: attributesToMerge,
    typeMappings,
  });

  Object.assign(mergedAttributes, suppliedEncryptedAttributes);

  // The stored encrypted attributes that the update does not replace. They are ciphertext, so they
  // are kept out of the encryption.
  const retainedEncryptedAttributes: Record<string, unknown> = {};
  for (const attributeName of encryptedAttributeNames) {
    if (
      !Object.hasOwn(suppliedEncryptedAttributes, attributeName) &&
      mergedAttributes[attributeName] !== undefined
    ) {
      retainedEncryptedAttributes[attributeName] = mergedAttributes[attributeName];
      delete mergedAttributes[attributeName];
    }
  }

  // The retained ciphertext is bound to the stored attributes (AAD). It stays valid unless the
  // merge changes what it is bound to.
  if (
    Object.keys(retainedEncryptedAttributes).length > 0 &&
    !encryptionHelper.hasSameAAD(type, storedAttributes, mergedAttributes)
  ) {
    // The stored encrypted attributes are bound to the stored attributes, so they are decrypted
    // against those, without the ones that the update replaces.
    const storedAttributesToDecrypt = { ...storedAttributes };
    for (const attributeName of Object.keys(suppliedEncryptedAttributes)) {
      delete storedAttributesToDecrypt[attributeName];
    }

    const { attributes: decryptedAttributes, error } = await encryptionHelper.decryptAttributes(
      type,
      id,
      namespace,
      storedAttributesToDecrypt
    );

    if (error) {
      // The stored encrypted attributes cannot be encrypted again against the merged attributes.
      // Written back as they are stored, they would be bound to attributes that they were not
      // encrypted with, and no key could decrypt them again. The reason for the failure is not
      // known here: another Kibana node may still be able to decrypt them. So nothing is written.
      // The encryption extension logs the attribute that it failed to decrypt.
      throw SavedObjectsErrorHelpers.createBadRequestError(
        `Unable to update saved object [${type}/${id}] because its stored encrypted attributes cannot be decrypted. Provide a value for each encrypted attribute, or set it to null to remove it`
      );
    }

    // The decrypted attributes are encrypted again, against the merged attributes.
    for (const attributeName of Object.keys(retainedEncryptedAttributes)) {
      mergedAttributes[attributeName] = decryptedAttributes[attributeName];
      delete retainedEncryptedAttributes[attributeName];
    }
  }

  // Decrypted values only ever go into `mergedAttributes`, and those are always encrypted here.
  return {
    ...(await encryptionHelper.optionallyEncryptAttributes(type, id, namespace, mergedAttributes)),
    ...retainedEncryptedAttributes,
  };
};
