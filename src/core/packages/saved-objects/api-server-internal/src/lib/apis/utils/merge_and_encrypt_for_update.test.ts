/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { cloneDeep } from 'lodash';
import type {
  SavedObjectsTypeMappingDefinition,
  SavedObjectsUpdateEncryptionRequirements,
} from '@kbn/core-saved-objects-server';
import { apiHelperMocks, type EncryptionHelperMock } from '../../../mocks/api_helpers.mocks';
import { mergeAndEncryptForUpdate } from './merge_and_encrypt_for_update';

const TYPE = 'encrypted-type';
const ID = 'some-id';
const NAMESPACE = 'some-space';
const ENCRYPTED_ATTRIBUTES = ['secretOne', 'secretTwo'];
const ENCRYPTED_PREFIX = 'encrypted:';

const typeMappings: SavedObjectsTypeMappingDefinition = { properties: {} };

const encryptValue = (value: unknown) => `${ENCRYPTED_PREFIX}${JSON.stringify(value)}`;

/** Encrypts every encrypted attribute that has a value, like the encryption extension does. */
const encryptAttributes = (attributes: Record<string, unknown>) => {
  const encryptedAttributes = { ...attributes };
  for (const attributeName of ENCRYPTED_ATTRIBUTES) {
    if (encryptedAttributes[attributeName] != null) {
      encryptedAttributes[attributeName] = encryptValue(encryptedAttributes[attributeName]);
    }
  }
  return encryptedAttributes;
};

/** Decrypts every encrypted attribute that has a value, and throws if one is not a ciphertext. */
const decryptAttributes = (attributes: Record<string, unknown>) => {
  const decryptedAttributes = { ...attributes };
  for (const attributeName of ENCRYPTED_ATTRIBUTES) {
    const value = decryptedAttributes[attributeName];
    if (value == null) {
      continue;
    }
    if (typeof value !== 'string' || !value.startsWith(ENCRYPTED_PREFIX)) {
      throw new Error(`Attribute "${attributeName}" is not encrypted`);
    }
    decryptedAttributes[attributeName] = JSON.parse(value.slice(ENCRYPTED_PREFIX.length));
  }
  return decryptedAttributes;
};

const NO_ENCRYPTION: SavedObjectsUpdateEncryptionRequirements = {
  decryptCurrent: false,
  encryptRequirement: 'none',
};
const ENCRYPT_ONLY: SavedObjectsUpdateEncryptionRequirements = {
  decryptCurrent: false,
  encryptRequirement: 'post-merge',
};
const DECRYPT_AND_ENCRYPT: SavedObjectsUpdateEncryptionRequirements = {
  decryptCurrent: true,
  encryptRequirement: 'post-merge',
};

describe('mergeAndEncryptForUpdate', () => {
  let encryptionHelper: EncryptionHelperMock;
  let storedAttributes: Record<string, unknown>;

  const mergeAndEncrypt = (
    updatedAttributes: unknown,
    { mergeAttributes = true }: { mergeAttributes?: boolean } = {}
  ) =>
    mergeAndEncryptForUpdate({
      encryptionHelper,
      type: TYPE,
      id: ID,
      namespace: NAMESPACE,
      storedAttributes,
      updatedAttributes,
      typeMappings,
      mergeAttributes,
    });

  beforeEach(() => {
    encryptionHelper = apiHelperMocks.createEncryptionHelper();
    encryptionHelper.getEncryptedAttributes.mockReturnValue(new Set(ENCRYPTED_ATTRIBUTES));
    encryptionHelper.optionallyEncryptAttributes.mockImplementation(
      async (type, id, namespace, attributes) =>
        encryptAttributes(attributes as Record<string, unknown>) as typeof attributes
    );
    encryptionHelper.decryptAttributes.mockImplementation(
      async (type, id, namespace, attributes) => ({
        attributes: decryptAttributes(attributes as Record<string, unknown>) as typeof attributes,
      })
    );

    storedAttributes = {
      title: 'stored-title',
      aad: { kind: 'stored-kind', nested: { one: 'stored-one', two: 'stored-two' } },
      secretOne: encryptValue('stored-secret-one'),
      secretTwo: encryptValue({ token: 'stored-token', nested: { key: 'stored-key' } }),
    };
  });

  describe('when the attributes are not merged', () => {
    it('encrypts the supplied attributes on their own', async () => {
      const updatedAttributes = { title: 'new-title', secretOne: 'new-secret-one' };

      await expect(mergeAndEncrypt(updatedAttributes, { mergeAttributes: false })).resolves.toEqual(
        { title: 'new-title', secretOne: encryptValue('new-secret-one') }
      );

      expect(encryptionHelper.optionallyEncryptAttributes).toHaveBeenCalledTimes(1);
      expect(encryptionHelper.optionallyEncryptAttributes).toHaveBeenCalledWith(
        TYPE,
        ID,
        NAMESPACE,
        updatedAttributes
      );
      expect(encryptionHelper.getUpdateEncryptionRequirements).not.toHaveBeenCalled();
      expect(encryptionHelper.decryptAttributes).not.toHaveBeenCalled();
    });
  });

  describe('when no encryption is required', () => {
    beforeEach(() => {
      encryptionHelper.getUpdateEncryptionRequirements.mockReturnValue(NO_ENCRYPTION);
    });

    it('merges the supplied attributes into the stored ones without decrypting or encrypting', async () => {
      const updatedAttributes = { title: 'new-title' };

      await expect(mergeAndEncrypt(updatedAttributes)).resolves.toEqual({
        ...storedAttributes,
        title: 'new-title',
      });

      expect(encryptionHelper.getUpdateEncryptionRequirements).toHaveBeenCalledWith(TYPE, {
        updatedAttributes,
        storedAttributes,
        mergedAttributes: { ...storedAttributes, title: 'new-title' },
      });
      expect(encryptionHelper.decryptAttributes).not.toHaveBeenCalled();
      expect(encryptionHelper.optionallyEncryptAttributes).not.toHaveBeenCalled();
    });

    it('determines the requirements from the stored attributes as they are stored and the merged attributes', async () => {
      const storedAttributesBeforeUpdate = cloneDeep(storedAttributes);
      // the merge must not have changed the stored attributes when the requirements are determined
      let params: unknown;
      encryptionHelper.getUpdateEncryptionRequirements.mockImplementation(
        (type, requirementsParams) => {
          params = cloneDeep(requirementsParams);
          return NO_ENCRYPTION;
        }
      );
      const updatedAttributes = { aad: { nested: { two: 'new-two' } }, secretOne: null };

      await mergeAndEncrypt(updatedAttributes);

      expect(params).toEqual({
        updatedAttributes,
        storedAttributes: storedAttributesBeforeUpdate,
        mergedAttributes: {
          ...storedAttributesBeforeUpdate,
          aad: { kind: 'stored-kind', nested: { one: 'stored-one', two: 'new-two' } },
          secretOne: null,
        },
      });
    });

    it('never decrypts the stored attributes, even if the requirements ask for it', async () => {
      // the type does not allow these requirements, they would store the decrypted attributes
      encryptionHelper.getUpdateEncryptionRequirements.mockReturnValue({
        decryptCurrent: true,
        encryptRequirement: 'none',
      } as unknown as SavedObjectsUpdateEncryptionRequirements);

      await expect(mergeAndEncrypt({ title: 'new-title' })).resolves.toEqual({
        ...storedAttributes,
        title: 'new-title',
      });

      expect(encryptionHelper.decryptAttributes).not.toHaveBeenCalled();
      expect(encryptionHelper.optionallyEncryptAttributes).not.toHaveBeenCalled();
    });

    it('removes an encrypted attribute that is supplied as `null` and keeps the other ones as stored', async () => {
      // what the extension asks for when the update has no value to encrypt
      await expect(mergeAndEncrypt({ secretOne: null })).resolves.toEqual({
        ...storedAttributes,
        secretOne: null,
      });

      expect(encryptionHelper.decryptAttributes).not.toHaveBeenCalled();
      expect(encryptionHelper.optionallyEncryptAttributes).not.toHaveBeenCalled();
    });

    it('does not change the stored attributes', async () => {
      const storedAttributesBeforeUpdate = cloneDeep(storedAttributes);

      await mergeAndEncrypt({
        title: 'new-title',
        other: 'new-attribute',
        aad: { nested: { two: 'new-two' } },
      });

      expect(storedAttributes).toEqual(storedAttributesBeforeUpdate);
    });
  });

  describe('when the stored attributes are not decrypted', () => {
    beforeEach(() => {
      encryptionHelper.getUpdateEncryptionRequirements.mockReturnValue(ENCRYPT_ONLY);
    });

    it('encrypts the supplied encrypted attributes and keeps the other ones exactly as they are stored', async () => {
      const result = await mergeAndEncrypt({ title: 'new-title', secretOne: 'new-secret-one' });

      expect(encryptionHelper.decryptAttributes).not.toHaveBeenCalled();
      // the stored ciphertext must not be encrypted a second time
      expect(encryptionHelper.optionallyEncryptAttributes).toHaveBeenCalledTimes(1);
      expect(encryptionHelper.optionallyEncryptAttributes).toHaveBeenCalledWith(
        TYPE,
        ID,
        NAMESPACE,
        { title: 'new-title', aad: storedAttributes.aad, secretOne: 'new-secret-one' }
      );
      expect(result).toEqual({
        title: 'new-title',
        aad: storedAttributes.aad,
        secretOne: encryptValue('new-secret-one'),
        secretTwo: storedAttributes.secretTwo,
      });
    });

    it('encrypts the merged attributes if the update replaces every encrypted attribute', async () => {
      const result = await mergeAndEncrypt({
        aad: { kind: 'new-kind' },
        secretOne: 'new-secret-one',
        secretTwo: { token: 'new-token' },
      });

      const expectedMergedAttributes = {
        title: 'stored-title',
        aad: { kind: 'new-kind', nested: { one: 'stored-one', two: 'stored-two' } },
        secretOne: 'new-secret-one',
        secretTwo: { token: 'new-token' },
      };
      expect(encryptionHelper.decryptAttributes).not.toHaveBeenCalled();
      expect(encryptionHelper.optionallyEncryptAttributes).toHaveBeenCalledTimes(1);
      expect(encryptionHelper.optionallyEncryptAttributes).toHaveBeenCalledWith(
        TYPE,
        ID,
        NAMESPACE,
        expectedMergedAttributes
      );
      expect(result).toEqual(encryptAttributes(expectedMergedAttributes));
    });

    it('removes an encrypted attribute that is supplied as `null`', async () => {
      const result = await mergeAndEncrypt({ secretOne: 'new-secret-one', secretTwo: null });

      expect(encryptionHelper.decryptAttributes).not.toHaveBeenCalled();
      expect(result).toEqual({
        title: storedAttributes.title,
        aad: storedAttributes.aad,
        secretOne: encryptValue('new-secret-one'),
        secretTwo: null,
      });
    });
  });

  describe('when the update keeps some of the stored encrypted attributes', () => {
    beforeEach(() => {
      encryptionHelper.getUpdateEncryptionRequirements.mockReturnValue(DECRYPT_AND_ENCRYPT);
    });

    it('decrypts the stored attributes, merges, and encrypts the result', async () => {
      const storedAttributesBeforeUpdate = cloneDeep(storedAttributes);

      const result = await mergeAndEncrypt({ aad: { nested: { two: 'new-two' } } });

      // the stored encrypted attributes are bound to the stored attributes, not to the merged ones
      expect(encryptionHelper.decryptAttributes).toHaveBeenCalledTimes(1);
      expect(encryptionHelper.decryptAttributes).toHaveBeenCalledWith(
        TYPE,
        ID,
        NAMESPACE,
        storedAttributesBeforeUpdate
      );

      const expectedMergedAttributes = {
        title: 'stored-title',
        aad: { kind: 'stored-kind', nested: { one: 'stored-one', two: 'new-two' } },
        secretOne: 'stored-secret-one',
        secretTwo: { token: 'stored-token', nested: { key: 'stored-key' } },
      };
      expect(encryptionHelper.optionallyEncryptAttributes).toHaveBeenCalledTimes(1);
      expect(encryptionHelper.optionallyEncryptAttributes).toHaveBeenCalledWith(
        TYPE,
        ID,
        NAMESPACE,
        expectedMergedAttributes
      );
      expect(result).toEqual(encryptAttributes(expectedMergedAttributes));
    });

    it('does not decrypt the stored value of a supplied encrypted attribute', async () => {
      await mergeAndEncrypt({ secretOne: 'new-secret-one' });

      const { secretOne, ...storedAttributesToDecrypt } = storedAttributes;
      expect(encryptionHelper.decryptAttributes).toHaveBeenCalledWith(
        TYPE,
        ID,
        NAMESPACE,
        storedAttributesToDecrypt
      );
    });

    it('replaces a supplied encrypted attribute as a whole, without merging it', async () => {
      // a merge would keep `nested` of the stored value, and turn the numeric key into an array index
      const suppliedSecret = { 0: 'first', token: 'new-token' };

      const result = (await mergeAndEncrypt({ secretTwo: suppliedSecret })) as Record<
        string,
        unknown
      >;

      expect(encryptionHelper.optionallyEncryptAttributes).toHaveBeenCalledWith(
        TYPE,
        ID,
        NAMESPACE,
        expect.objectContaining({ secretOne: 'stored-secret-one', secretTwo: suppliedSecret })
      );
      expect(result.secretTwo).toBe(encryptValue(suppliedSecret));
    });

    it('keeps the stored value of an encrypted attribute that is supplied as `undefined`', async () => {
      const result = await mergeAndEncrypt({ secretOne: 'new-secret-one', secretTwo: undefined });

      expect(result).toEqual({
        title: storedAttributes.title,
        aad: storedAttributes.aad,
        secretOne: encryptValue('new-secret-one'),
        secretTwo: storedAttributes.secretTwo,
      });
    });

    it('does not change the stored attributes or the supplied attributes', async () => {
      // the supplied encrypted attribute is taken out of the merge, and its stored value is dropped
      const updatedAttributes = {
        title: 'new-title',
        aad: { nested: { two: 'new-two' } },
        secretOne: 'new-secret-one',
      };
      const storedAttributesBeforeUpdate = cloneDeep(storedAttributes);
      const updatedAttributesBeforeUpdate = cloneDeep(updatedAttributes);

      await mergeAndEncrypt(updatedAttributes);

      expect(storedAttributes).toEqual(storedAttributesBeforeUpdate);
      expect(updatedAttributes).toEqual(updatedAttributesBeforeUpdate);
    });

    describe('and the stored attributes cannot be decrypted', () => {
      beforeEach(() => {
        encryptionHelper.decryptAttributes.mockImplementation(
          async (type, id, namespace, attributes) => ({
            attributes,
            error: new Error('Failed to decrypt'),
          })
        );
      });

      it('keeps the stored encrypted attributes exactly as they are stored', async () => {
        const result = await mergeAndEncrypt({ aad: { kind: 'new-kind' } });

        expect(result).toEqual({
          title: 'stored-title',
          aad: { kind: 'new-kind', nested: { one: 'stored-one', two: 'stored-two' } },
          secretOne: storedAttributes.secretOne,
          secretTwo: storedAttributes.secretTwo,
        });
        // the stored ciphertext must not be encrypted a second time
        expect(encryptionHelper.optionallyEncryptAttributes).toHaveBeenCalledWith(
          TYPE,
          ID,
          NAMESPACE,
          {
            title: 'stored-title',
            aad: { kind: 'new-kind', nested: { one: 'stored-one', two: 'stored-two' } },
          }
        );
      });

      it('encrypts the supplied encrypted attributes and keeps the other ones as stored', async () => {
        const result = await mergeAndEncrypt({ secretOne: 'new-secret-one' });

        expect(result).toEqual({
          title: storedAttributes.title,
          aad: storedAttributes.aad,
          secretOne: encryptValue('new-secret-one'),
          secretTwo: storedAttributes.secretTwo,
        });
      });
    });

    it('fails and encrypts nothing if decryption throws', async () => {
      encryptionHelper.decryptAttributes.mockRejectedValue(new Error('Unexpected failure'));

      await expect(mergeAndEncrypt({ aad: { kind: 'new-kind' } })).rejects.toThrow(
        'Unexpected failure'
      );

      expect(encryptionHelper.optionallyEncryptAttributes).not.toHaveBeenCalled();
    });

    it('fails if the merged attributes cannot be encrypted', async () => {
      encryptionHelper.optionallyEncryptAttributes.mockRejectedValue(
        new Error('Failed to encrypt')
      );

      await expect(mergeAndEncrypt({ aad: { kind: 'new-kind' } })).rejects.toThrow(
        'Failed to encrypt'
      );
    });
  });
});
