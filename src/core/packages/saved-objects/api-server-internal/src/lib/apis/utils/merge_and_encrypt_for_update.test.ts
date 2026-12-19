/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { cloneDeep } from 'lodash';
import type { SavedObjectsTypeMappingDefinition } from '@kbn/core-saved-objects-server';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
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
      expect(encryptionHelper.hasSameAAD).not.toHaveBeenCalled();
      expect(encryptionHelper.decryptAttributes).not.toHaveBeenCalled();
    });
  });

  describe('when the type has no encrypted attributes', () => {
    beforeEach(() => {
      encryptionHelper.getEncryptedAttributes.mockReturnValue(new Set());
      // a type that is not encryptable gets its attributes back as they are
      encryptionHelper.optionallyEncryptAttributes.mockImplementation(
        async (type, id, namespace, attributes) => attributes
      );
    });

    it('merges the supplied attributes into the stored ones', async () => {
      const expectedMergedAttributes = {
        title: 'new-title',
        aad: { kind: 'stored-kind', nested: { one: 'stored-one', two: 'new-two' } },
        secretOne: storedAttributes.secretOne,
        secretTwo: storedAttributes.secretTwo,
      };

      await expect(
        mergeAndEncrypt({ title: 'new-title', aad: { nested: { two: 'new-two' } } })
      ).resolves.toEqual(expectedMergedAttributes);

      expect(encryptionHelper.optionallyEncryptAttributes).toHaveBeenCalledTimes(1);
      expect(encryptionHelper.optionallyEncryptAttributes).toHaveBeenCalledWith(
        TYPE,
        ID,
        NAMESPACE,
        expectedMergedAttributes
      );
      expect(encryptionHelper.hasSameAAD).not.toHaveBeenCalled();
      expect(encryptionHelper.decryptAttributes).not.toHaveBeenCalled();
    });
  });

  describe('when the update keeps no stored encrypted attribute', () => {
    it('encrypts the merged attributes', async () => {
      const result = await mergeAndEncrypt({
        title: 'new-title',
        secretOne: 'new-secret-one',
        secretTwo: { token: 'new-token' },
      });

      const expectedMergedAttributes = {
        title: 'new-title',
        aad: storedAttributes.aad,
        secretOne: 'new-secret-one',
        secretTwo: { token: 'new-token' },
      };
      expect(encryptionHelper.hasSameAAD).not.toHaveBeenCalled();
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

    it('encrypts the merged attributes without decrypting if the update changes the AAD', async () => {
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
      expect(encryptionHelper.hasSameAAD).not.toHaveBeenCalled();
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

      expect(encryptionHelper.hasSameAAD).not.toHaveBeenCalled();
      expect(encryptionHelper.decryptAttributes).not.toHaveBeenCalled();
      expect(result).toEqual({
        title: storedAttributes.title,
        aad: storedAttributes.aad,
        secretOne: encryptValue('new-secret-one'),
        secretTwo: null,
      });
    });
  });

  describe('when the merge does not change the AAD', () => {
    beforeEach(() => {
      encryptionHelper.hasSameAAD.mockReturnValue(true);
    });

    it('merges the supplied attributes into the stored ones without decrypting', async () => {
      await expect(mergeAndEncrypt({ title: 'new-title' })).resolves.toEqual({
        ...storedAttributes,
        title: 'new-title',
      });

      expect(encryptionHelper.decryptAttributes).not.toHaveBeenCalled();
      // the stored ciphertext must not be encrypted a second time
      expect(encryptionHelper.optionallyEncryptAttributes).toHaveBeenCalledTimes(1);
      expect(encryptionHelper.optionallyEncryptAttributes).toHaveBeenCalledWith(
        TYPE,
        ID,
        NAMESPACE,
        { title: 'new-title', aad: storedAttributes.aad }
      );
    });

    it('compares the stored attributes as they are stored with the merged attributes', async () => {
      const storedAttributesBeforeUpdate = cloneDeep(storedAttributes);
      // the merge must not have changed the stored attributes when the AAD is compared
      let comparedArguments: unknown;
      encryptionHelper.hasSameAAD.mockImplementation((type, attributes, otherAttributes) => {
        comparedArguments = cloneDeep([type, attributes, otherAttributes]);
        return true;
      });

      await mergeAndEncrypt({ aad: { nested: { two: 'new-two' } }, secretOne: null });

      expect(encryptionHelper.hasSameAAD).toHaveBeenCalledTimes(1);
      expect(comparedArguments).toEqual([
        TYPE,
        storedAttributesBeforeUpdate,
        // the merged attributes, without the stored ciphertext that the update keeps
        {
          title: 'stored-title',
          aad: { kind: 'stored-kind', nested: { one: 'stored-one', two: 'new-two' } },
          secretOne: null,
        },
      ]);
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

    it('removes an encrypted attribute that is supplied as `null` and keeps the other ones as stored', async () => {
      await expect(mergeAndEncrypt({ secretOne: null })).resolves.toEqual({
        ...storedAttributes,
        secretOne: null,
      });

      expect(encryptionHelper.decryptAttributes).not.toHaveBeenCalled();
    });

    it('keeps the stored value of an encrypted attribute that is supplied as `undefined`', async () => {
      const result = await mergeAndEncrypt({ secretOne: 'new-secret-one', secretTwo: undefined });

      expect(encryptionHelper.decryptAttributes).not.toHaveBeenCalled();
      expect(result).toEqual({
        title: storedAttributes.title,
        aad: storedAttributes.aad,
        secretOne: encryptValue('new-secret-one'),
        secretTwo: storedAttributes.secretTwo,
      });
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

  describe('when the merge changes the AAD', () => {
    beforeEach(() => {
      encryptionHelper.hasSameAAD.mockReturnValue(false);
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

      it('fails with a bad request error and encrypts nothing', async () => {
        const storedAttributesBeforeUpdate = cloneDeep(storedAttributes);

        const error = (await mergeAndEncrypt({ aad: { kind: 'new-kind' } }).catch(
          (e) => e
        )) as Error;

        expect(SavedObjectsErrorHelpers.isBadRequestError(error)).toBe(true);
        expect(error.message).toBe(
          `Unable to update saved object [${TYPE}/${ID}] because its stored encrypted attributes cannot be decrypted. Provide a value for each encrypted attribute, or set it to null to remove it: Bad Request`
        );
        expect(encryptionHelper.optionallyEncryptAttributes).not.toHaveBeenCalled();
        expect(storedAttributes).toEqual(storedAttributesBeforeUpdate);
      });

      it('fails if the update supplies only some of the stored encrypted attributes', async () => {
        const error = (await mergeAndEncrypt({
          aad: { kind: 'new-kind' },
          secretOne: 'new-secret-one',
        }).catch((e) => e)) as Error;

        expect(SavedObjectsErrorHelpers.isBadRequestError(error)).toBe(true);
        expect(encryptionHelper.optionallyEncryptAttributes).not.toHaveBeenCalled();
      });

      it('succeeds without decrypting if the update sets every stored encrypted attribute to `null`', async () => {
        const result = await mergeAndEncrypt({
          aad: { kind: 'new-kind' },
          secretOne: null,
          secretTwo: null,
        });

        expect(encryptionHelper.decryptAttributes).not.toHaveBeenCalled();
        expect(result).toEqual({
          title: 'stored-title',
          aad: { kind: 'new-kind', nested: { one: 'stored-one', two: 'stored-two' } },
          secretOne: null,
          secretTwo: null,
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
  });

  it('fails if the merged attributes cannot be encrypted', async () => {
    encryptionHelper.optionallyEncryptAttributes.mockRejectedValue(new Error('Failed to encrypt'));

    await expect(mergeAndEncrypt({ aad: { kind: 'new-kind' } })).rejects.toThrow(
      'Failed to encrypt'
    );
  });
});
