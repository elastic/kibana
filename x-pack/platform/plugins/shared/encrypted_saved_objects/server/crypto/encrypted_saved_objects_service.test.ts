/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Crypto } from '@elastic/node-crypto';
import nodeCrypto from '@elastic/node-crypto';
import { cloneDeep, merge } from 'lodash';

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { mockAuthenticatedUser } from '@kbn/core-security-common/mocks';

import { EncryptedSavedObjectsService } from './encrypted_saved_objects_service';
import { EncryptionError } from './encryption_error';

function createNodeCryptMock(encryptionKey: string) {
  const crypto = nodeCrypto({ encryptionKey });
  const nodeCryptoMock: jest.Mocked<Crypto> = {
    encrypt: jest.fn(),
    decrypt: jest.fn(),
    encryptSync: jest.fn(),
    decryptSync: jest.fn(),
  };

  // Call actual `@elastic/node-crypto` by default, but allow to override implementation in tests.
  nodeCryptoMock.encrypt.mockImplementation(async (input: any, aad?: string) =>
    crypto.encrypt(input, aad)
  );
  nodeCryptoMock.decrypt.mockImplementation(
    async (encryptedOutput: string | Buffer, aad?: string) => crypto.decrypt(encryptedOutput, aad)
  );
  nodeCryptoMock.encryptSync.mockImplementation((input: any, aad?: string) =>
    crypto.encryptSync(input, aad)
  );
  nodeCryptoMock.decryptSync.mockImplementation((encryptedOutput: string | Buffer, aad?: string) =>
    crypto.decryptSync(encryptedOutput, aad)
  );

  return nodeCryptoMock;
}

let mockNodeCrypto: jest.Mocked<Crypto>;
let mockLogger: ReturnType<typeof loggingSystemMock.createLogger>;
let service: EncryptedSavedObjectsService;
beforeEach(() => {
  mockNodeCrypto = createNodeCryptMock('encryption-key-abc');
  mockLogger = loggingSystemMock.createLogger();

  service = new EncryptedSavedObjectsService({
    primaryCrypto: mockNodeCrypto,
    logger: mockLogger,
  });
});

afterEach(() => jest.resetAllMocks());

describe('#registerType', () => {
  it('throws if `attributesToEncrypt` is empty', () => {
    expect(() =>
      service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set() })
    ).toThrow('The "attributesToEncrypt" array for "known-type-1" is empty.');
  });

  it('throws if `type` has been registered already', () => {
    service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set(['attr']) });
    expect(() =>
      service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set(['attr']) })
    ).toThrow('The "known-type-1" saved object type is already registered.');
  });
});

describe('#isRegistered', () => {
  it('correctly determines whether the specified type is registered', () => {
    expect(service.isRegistered('known-type-1')).toBe(false);
    expect(service.isRegistered('known-type-2')).toBe(false);
    expect(service.isRegistered('unknown-type')).toBe(false);

    service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set(['attr-1']) });
    expect(service.isRegistered('known-type-1')).toBe(true);
    expect(service.isRegistered('known-type-2')).toBe(false);
    expect(service.isRegistered('unknown-type')).toBe(false);

    service.registerType({ type: 'known-type-2', attributesToEncrypt: new Set(['attr-2']) });
    expect(service.isRegistered('known-type-1')).toBe(true);
    expect(service.isRegistered('known-type-2')).toBe(true);
    expect(service.isRegistered('unknown-type')).toBe(false);
  });
});

describe('#stripOrDecryptAttributes', () => {
  it('does not strip attributes from unknown types', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    await expect(
      service.stripOrDecryptAttributes({ id: 'unknown-id', type: 'unknown-type' }, attributes)
    ).resolves.toEqual({ attributes: { attrOne: 'one', attrTwo: 'two', attrThree: 'three' } });
  });

  it('does not strip any attributes if none of them are supposed to be encrypted', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set(['attrFour']) });

    await expect(
      service.stripOrDecryptAttributes({ id: 'known-id', type: 'known-type-1' }, attributes)
    ).resolves.toEqual({ attributes: { attrOne: 'one', attrTwo: 'two', attrThree: 'three' } });
  });

  it('strips only attributes that are supposed to be encrypted', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree']),
    });

    await expect(
      service.stripOrDecryptAttributes({ id: 'known-id', type: 'known-type-1' }, attributes)
    ).resolves.toEqual({ attributes: { attrTwo: 'two' } });
  });

  describe('with `dangerouslyExposeValue`', () => {
    it('decrypts and exposes values with `dangerouslyExposeValue` set to `true`', async () => {
      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set([
          'attrOne',
          { key: 'attrThree', dangerouslyExposeValue: true },
        ]),
      });

      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };
      const encryptedAttributes = await service.encryptAttributes(
        { type: 'known-type-1', id: 'object-id' },
        attributes
      );

      const mockUser = mockAuthenticatedUser();
      await expect(
        service.stripOrDecryptAttributes(
          { type: 'known-type-1', id: 'object-id' },
          encryptedAttributes,
          undefined,
          { user: mockUser }
        )
      ).resolves.toEqual({ attributes: { attrTwo: 'two', attrThree: 'three' } });
    });

    it('exposes values with `dangerouslyExposeValue` set to `true` using original attributes if provided', async () => {
      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set([
          'attrOne',
          { key: 'attrThree', dangerouslyExposeValue: true },
        ]),
      });

      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };
      const encryptedAttributes = {
        attrOne: 'fake-enc-one',
        attrTwo: 'two',
        attrThree: 'fake-enc-three',
      };

      await expect(
        service.stripOrDecryptAttributes(
          { type: 'known-type-1', id: 'object-id' },
          encryptedAttributes,
          attributes
        )
      ).resolves.toEqual({ attributes: { attrTwo: 'two', attrThree: 'three' } });
    });

    it('strips attributes with `dangerouslyExposeValue` set to `true` if failed to decrypt', async () => {
      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set([
          'attrOne',
          { key: 'attrThree', dangerouslyExposeValue: true },
        ]),
      });

      const attributes = {
        attrZero: 'zero',
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: 'three',
        attrFour: 'four',
      };
      const encryptedAttributes = await service.encryptAttributes(
        { type: 'known-type-1', id: 'object-id' },
        attributes
      );

      encryptedAttributes.attrThree = 'some-undecryptable-value';

      const mockUser = mockAuthenticatedUser();
      const { attributes: decryptedAttributes, error } = await service.stripOrDecryptAttributes(
        { type: 'known-type-1', id: 'object-id' },
        encryptedAttributes,
        undefined,
        { user: mockUser }
      );

      expect(decryptedAttributes).toEqual({ attrZero: 'zero', attrTwo: 'two', attrFour: 'four' });
      expect(error).toMatchInlineSnapshot(
        `[Error: Unable to decrypt attribute "attrThree" of saved object "known-type-1,object-id"]`
      );
    });
  });

  describe('without encryption key', () => {
    beforeEach(() => {
      service = new EncryptedSavedObjectsService({
        logger: loggingSystemMock.create().get(),
      });
    });

    it('does not fail if none of attributes are supposed to be encrypted', async () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set(['attrFour']) });

      await expect(
        service.stripOrDecryptAttributes({ id: 'known-id', type: 'known-type-1' }, attributes)
      ).resolves.toEqual({ attributes: { attrOne: 'one', attrTwo: 'two', attrThree: 'three' } });
    });

    it('does not fail if there are attributes are supposed to be encrypted, but should be stripped', async () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrOne', 'attrThree']),
      });

      await expect(
        service.stripOrDecryptAttributes({ id: 'known-id', type: 'known-type-1' }, attributes)
      ).resolves.toEqual({ attributes: { attrTwo: 'two' } });
    });

    it('fails if needs to decrypt any attribute', async () => {
      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set([
          'attrOne',
          { key: 'attrThree', dangerouslyExposeValue: true },
        ]),
      });

      const mockUser = mockAuthenticatedUser();
      const { attributes, error } = await service.stripOrDecryptAttributes(
        { type: 'known-type-1', id: 'object-id' },
        { attrOne: 'one', attrTwo: 'two', attrThree: 'three' },
        undefined,
        { user: mockUser }
      );

      expect(attributes).toEqual({ attrTwo: 'two' });

      const encryptionError = error as EncryptionError;
      expect(encryptionError.attributeName).toBe('attrThree');
      expect(encryptionError.message).toBe(
        'Unable to decrypt attribute "attrThree" of saved object "known-type-1,object-id"'
      );
      expect(encryptionError.cause).toEqual(
        new Error('Decryption is disabled because of missing decryption keys.')
      );
    });
  });
});

describe('#stripOrDecryptAttributesSync', () => {
  it('does not strip attributes from unknown types', () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    expect(
      service.stripOrDecryptAttributesSync({ id: 'unknown-id', type: 'unknown-type' }, attributes)
    ).toEqual({ attributes: { attrOne: 'one', attrTwo: 'two', attrThree: 'three' } });
  });

  it('does not strip any attributes if none of them are supposed to be encrypted', () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set(['attrFour']) });

    expect(
      service.stripOrDecryptAttributesSync({ id: 'known-id', type: 'known-type-1' }, attributes)
    ).toEqual({ attributes: { attrOne: 'one', attrTwo: 'two', attrThree: 'three' } });
  });

  it('strips only attributes that are supposed to be encrypted', () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree']),
    });

    expect(
      service.stripOrDecryptAttributesSync({ id: 'known-id', type: 'known-type-1' }, attributes)
    ).toEqual({ attributes: { attrTwo: 'two' } });
  });

  describe('with `dangerouslyExposeValue`', () => {
    it('decrypts and exposes values with `dangerouslyExposeValue` set to `true`', () => {
      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set([
          'attrOne',
          { key: 'attrThree', dangerouslyExposeValue: true },
        ]),
      });

      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };
      const encryptedAttributes = service.encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' },
        attributes
      );

      const mockUser = mockAuthenticatedUser();
      expect(
        service.stripOrDecryptAttributesSync(
          { type: 'known-type-1', id: 'object-id' },
          encryptedAttributes,
          undefined,
          { user: mockUser }
        )
      ).toEqual({ attributes: { attrTwo: 'two', attrThree: 'three' } });
    });

    it('exposes values with `dangerouslyExposeValue` set to `true` using original attributes if provided', () => {
      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set([
          'attrOne',
          { key: 'attrThree', dangerouslyExposeValue: true },
        ]),
      });

      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };
      const encryptedAttributes = {
        attrOne: 'fake-enc-one',
        attrTwo: 'two',
        attrThree: 'fake-enc-three',
      };

      expect(
        service.stripOrDecryptAttributesSync(
          { type: 'known-type-1', id: 'object-id' },
          encryptedAttributes,
          attributes
        )
      ).toEqual({ attributes: { attrTwo: 'two', attrThree: 'three' } });
    });

    it('strips attributes with `dangerouslyExposeValue` set to `true` if failed to decrypt', () => {
      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set([
          'attrOne',
          { key: 'attrThree', dangerouslyExposeValue: true },
        ]),
      });

      const attributes = {
        attrZero: 'zero',
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: 'three',
        attrFour: 'four',
      };
      const encryptedAttributes = service.encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' },
        attributes
      );

      encryptedAttributes.attrThree = 'some-undecryptable-value';

      const mockUser = mockAuthenticatedUser();
      const { attributes: decryptedAttributes, error } = service.stripOrDecryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' },
        encryptedAttributes,
        undefined,
        { user: mockUser }
      );

      expect(decryptedAttributes).toEqual({ attrZero: 'zero', attrTwo: 'two', attrFour: 'four' });
      expect(error).toMatchInlineSnapshot(
        `[Error: Unable to decrypt attribute "attrThree" of saved object "known-type-1,object-id"]`
      );
    });
  });

  describe('without encryption key', () => {
    beforeEach(() => {
      service = new EncryptedSavedObjectsService({
        logger: loggingSystemMock.create().get(),
      });
    });

    it('does not fail if none of attributes are supposed to be encrypted', () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set(['attrFour']) });

      expect(
        service.stripOrDecryptAttributesSync({ id: 'known-id', type: 'known-type-1' }, attributes)
      ).toEqual({ attributes: { attrOne: 'one', attrTwo: 'two', attrThree: 'three' } });
    });

    it('does not fail if there are attributes are supposed to be encrypted, but should be stripped', () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrOne', 'attrThree']),
      });

      expect(
        service.stripOrDecryptAttributesSync({ id: 'known-id', type: 'known-type-1' }, attributes)
      ).toEqual({ attributes: { attrTwo: 'two' } });
    });

    it('fails if needs to decrypt any attribute', () => {
      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set([
          'attrOne',
          { key: 'attrThree', dangerouslyExposeValue: true },
        ]),
      });

      const mockUser = mockAuthenticatedUser();
      const { attributes, error } = service.stripOrDecryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' },
        { attrOne: 'one', attrTwo: 'two', attrThree: 'three' },
        undefined,
        { user: mockUser }
      );

      expect(attributes).toEqual({ attrTwo: 'two' });

      const encryptionError = error as EncryptionError;
      expect(encryptionError.attributeName).toBe('attrThree');
      expect(encryptionError.message).toBe(
        'Unable to decrypt attribute "attrThree" of saved object "known-type-1,object-id"'
      );
      expect(encryptionError.cause).toEqual(
        new Error('Decryption is disabled because of missing decryption keys.')
      );
    });
  });
});

describe('#encryptAttributes', () => {
  beforeEach(() => {
    mockNodeCrypto.encrypt.mockImplementation(
      async (valueToEncrypt, aad) => `|${valueToEncrypt}|${aad}|`
    );

    service = new EncryptedSavedObjectsService({
      primaryCrypto: mockNodeCrypto,
      logger: loggingSystemMock.create().get(),
    });
  });

  it('does not encrypt attributes for unknown types', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    await expect(
      service.encryptAttributes({ type: 'unknown-type', id: 'object-id' }, attributes)
    ).resolves.toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  it('does not encrypt attributes for known, but not registered types', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    await expect(
      service.encryptAttributes({ type: 'known-type-1', id: 'object-id' }, attributes)
    ).resolves.toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  it('does not encrypt attributes that are not supposed to be encrypted', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set(['attrFour']) });

    await expect(
      service.encryptAttributes({ type: 'known-type-1', id: 'object-id' }, attributes)
    ).resolves.toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  it('encrypts only attributes that are supposed to be encrypted', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree', 'attrFour']),
      attributesToIncludeInAAD: new Set(['attrTwo']),
    });

    const mockUser = mockAuthenticatedUser();
    await expect(
      service.encryptAttributes({ type: 'known-type-1', id: 'object-id' }, attributes, {
        user: mockUser,
      })
    ).resolves.toEqual({
      attrOne: '|one|["known-type-1","object-id",{"attrTwo":"two"}]|',
      attrTwo: 'two',
      attrThree: '|three|["known-type-1","object-id",{"attrTwo":"two"}]|',
      attrFour: null,
    });
  });

  it('encrypts only using primary crypto', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null };

    const decryptionOnlyCrypto = createNodeCryptMock('some-key');
    service = new EncryptedSavedObjectsService({
      primaryCrypto: mockNodeCrypto,
      decryptionOnlyCryptos: [decryptionOnlyCrypto],
      logger: loggingSystemMock.create().get(),
    });
    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree', 'attrFour']),
      attributesToIncludeInAAD: new Set(['attrTwo']),
    });

    await expect(
      service.encryptAttributes({ type: 'known-type-1', id: 'object-id' }, attributes)
    ).resolves.toEqual({
      attrOne: '|one|["known-type-1","object-id",{"attrTwo":"two"}]|',
      attrTwo: 'two',
      attrThree: '|three|["known-type-1","object-id",{"attrTwo":"two"}]|',
      attrFour: null,
    });

    expect(decryptionOnlyCrypto.encrypt).not.toHaveBeenCalled();
    expect(decryptionOnlyCrypto.encryptSync).not.toHaveBeenCalled();
  });

  it('encrypts only attributes that are supposed to be encrypted even if not all provided', async () => {
    const attributes = { attrTwo: 'two', attrThree: 'three' };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree']),
      attributesToIncludeInAAD: new Set(['attrTwo']),
    });

    const mockUser = mockAuthenticatedUser();
    await expect(
      service.encryptAttributes({ type: 'known-type-1', id: 'object-id' }, attributes, {
        user: mockUser,
      })
    ).resolves.toEqual({
      attrTwo: 'two',
      attrThree: '|three|["known-type-1","object-id",{"attrTwo":"two"}]|',
    });
  });

  it('includes `namespace` into AAD if provided', async () => {
    const attributes = { attrTwo: 'two', attrThree: 'three' };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree']),
      attributesToIncludeInAAD: new Set(['attrTwo']),
    });

    const mockUser = mockAuthenticatedUser();
    await expect(
      service.encryptAttributes(
        { type: 'known-type-1', id: 'object-id', namespace: 'object-ns' },
        attributes,
        { user: mockUser }
      )
    ).resolves.toEqual({
      attrTwo: 'two',
      attrThree: '|three|["object-ns","known-type-1","object-id",{"attrTwo":"two"}]|',
    });
  });

  it('only includes specified attributes in AAD', async () => {
    const knownType1attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };
    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrThree']),
      attributesToIncludeInAAD: new Set(['attrOne', 'attrTwo']),
    });

    const knownType2attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };
    service.registerType({
      type: 'known-type-2',
      attributesToEncrypt: new Set(['attrThree']),
      attributesToIncludeInAAD: new Set(['attrOne']),
    });

    await expect(
      service.encryptAttributes({ type: 'known-type-1', id: 'object-id-1' }, knownType1attributes)
    ).resolves.toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: '|three|["known-type-1","object-id-1",{"attrOne":"one","attrTwo":"two"}]|',
    });
    await expect(
      service.encryptAttributes({ type: 'known-type-2', id: 'object-id-2' }, knownType2attributes)
    ).resolves.toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: '|three|["known-type-2","object-id-2",{"attrOne":"one"}]|',
    });
  });

  it('encrypts even if no attributes are included into AAD', async () => {
    const attributes = { attrOne: 'one', attrThree: 'three' };
    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree']),
    });

    await expect(
      service.encryptAttributes({ type: 'known-type-1', id: 'object-id-1' }, attributes)
    ).resolves.toEqual({
      attrOne: '|one|["known-type-1","object-id-1",{}]|',
      attrThree: '|three|["known-type-1","object-id-1",{}]|',
    });
  });

  it('fails if encryption of any attribute fails', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };
    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree']),
    });

    mockNodeCrypto.encrypt
      .mockResolvedValueOnce('Successfully encrypted attrOne')
      .mockRejectedValueOnce(new Error('Something went wrong with attrThree...'));

    const mockUser = mockAuthenticatedUser();
    await expect(
      service.encryptAttributes({ type: 'known-type-1', id: 'object-id' }, attributes, {
        user: mockUser,
      })
    ).rejects.toThrow(EncryptionError);

    expect(attributes).toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  describe('without encryption key', () => {
    beforeEach(() => {
      service = new EncryptedSavedObjectsService({
        logger: loggingSystemMock.create().get(),
      });
    });

    it('does not fail if none of attributes are supposed to be encrypted', async () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set(['attrFour']) });

      await expect(
        service.encryptAttributes({ type: 'known-type-1', id: 'object-id' }, attributes)
      ).resolves.toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: 'three',
      });
    });

    it('fails if needs to encrypt any attribute', async () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };
      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrOne', 'attrThree']),
      });

      const mockUser = mockAuthenticatedUser();
      await expect(
        service.encryptAttributes({ type: 'known-type-1', id: 'object-id' }, attributes, {
          user: mockUser,
        })
      ).rejects.toThrow(EncryptionError);

      expect(attributes).toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: 'three',
      });
    });
  });
});

describe('#decryptAttributes', () => {
  it('does not decrypt attributes for unknown types', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    await expect(
      service.decryptAttributes({ type: 'unknown-type', id: 'object-id' }, attributes)
    ).resolves.toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  it('does not decrypt attributes for known, but not registered types', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    await expect(
      service.decryptAttributes({ type: 'known-type-1', id: 'object-id' }, attributes)
    ).resolves.toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  it('does not decrypt attributes that are not supposed to be decrypted', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set(['attrFour']) });

    await expect(
      service.decryptAttributes({ type: 'known-type-1', id: 'object-id' }, attributes)
    ).resolves.toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  it('decrypts only attributes that are supposed to be decrypted', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree', 'attrFour']),
    });

    const encryptedAttributes = await service.encryptAttributes(
      { type: 'known-type-1', id: 'object-id' },
      attributes
    );
    expect(encryptedAttributes).toEqual({
      attrOne: expect.not.stringMatching(/^one$/),
      attrTwo: 'two',
      attrThree: expect.not.stringMatching(/^three$/),
      attrFour: null,
    });

    const mockUser = mockAuthenticatedUser();
    await expect(
      service.decryptAttributes({ type: 'known-type-1', id: 'object-id' }, encryptedAttributes, {
        user: mockUser,
      })
    ).resolves.toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
      attrFour: null,
    });
  });

  it('decrypts only attributes that are supposed to be encrypted even if not all provided', async () => {
    const attributes = { attrTwo: 'two', attrThree: 'three' };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree']),
    });

    const encryptedAttributes = await service.encryptAttributes(
      { type: 'known-type-1', id: 'object-id' },
      attributes
    );
    expect(encryptedAttributes).toEqual({
      attrTwo: 'two',
      attrThree: expect.not.stringMatching(/^three$/),
    });

    const mockUser = mockAuthenticatedUser();
    await expect(
      service.decryptAttributes({ type: 'known-type-1', id: 'object-id' }, encryptedAttributes, {
        user: mockUser,
      })
    ).resolves.toEqual({
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  it('decrypts if all attributes that contribute to AAD are present', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrThree']),
      attributesToIncludeInAAD: new Set(['attrTwo']),
    });

    const encryptedAttributes = await service.encryptAttributes(
      { type: 'known-type-1', id: 'object-id' },
      attributes
    );
    expect(encryptedAttributes).toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: expect.not.stringMatching(/^three$/),
    });

    const attributesWithoutAttr = { attrTwo: 'two', attrThree: encryptedAttributes.attrThree };

    const mockUser = mockAuthenticatedUser();
    await expect(
      service.decryptAttributes({ type: 'known-type-1', id: 'object-id' }, attributesWithoutAttr, {
        user: mockUser,
      })
    ).resolves.toEqual({
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  it('decrypts even if attributes in AAD are defined in a different order', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrThree']),
    });

    const encryptedAttributes = await service.encryptAttributes(
      { type: 'known-type-1', id: 'object-id' },
      attributes
    );
    expect(encryptedAttributes).toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: expect.not.stringMatching(/^three$/),
    });

    const attributesInDifferentOrder = {
      attrThree: encryptedAttributes.attrThree,
      attrTwo: 'two',
      attrOne: 'one',
    };

    const mockUser = mockAuthenticatedUser();
    await expect(
      service.decryptAttributes(
        { type: 'known-type-1', id: 'object-id' },
        attributesInDifferentOrder,
        { user: mockUser }
      )
    ).resolves.toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  it('decrypts if correct namespace is provided', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrThree']),
    });

    const encryptedAttributes = await service.encryptAttributes(
      { type: 'known-type-1', id: 'object-id', namespace: 'object-ns' },
      attributes
    );
    expect(encryptedAttributes).toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: expect.not.stringMatching(/^three$/),
    });

    const mockUser = mockAuthenticatedUser();
    await expect(
      service.decryptAttributes(
        { type: 'known-type-1', id: 'object-id', namespace: 'object-ns' },
        encryptedAttributes,
        { user: mockUser }
      )
    ).resolves.toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  describe('with isTypeBeingConverted option', () => {
    it('retries decryption without namespace', async () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrThree']),
        attributesToIncludeInAAD: new Set(['attrOne', 'attrTwo']),
      });

      const encryptedAttributes = service.encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' }, // namespace was not included in descriptor during encryption
        attributes
      );
      expect(encryptedAttributes).toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: expect.not.stringMatching(/^three$/),
      });

      const mockUser = mockAuthenticatedUser();
      await expect(
        service.decryptAttributes(
          { type: 'known-type-1', id: 'object-id', namespace: 'object-ns' },
          encryptedAttributes,
          { user: mockUser, isTypeBeingConverted: true }
        )
      ).resolves.toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: 'three',
      });
      expect(mockNodeCrypto.decrypt).toHaveBeenCalledTimes(2);
      expect(mockNodeCrypto.decrypt).toHaveBeenNthCalledWith(
        1, // first attempted to decrypt with the namespace in the descriptor (fail)
        expect.anything(),
        `["object-ns","known-type-1","object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
      expect(mockNodeCrypto.decrypt).toHaveBeenNthCalledWith(
        2, // then attempted to decrypt without the namespace in the descriptor (success)
        expect.anything(),
        `["known-type-1","object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
    });

    it('retries decryption without originId (old object ID)', async () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrThree']),
        attributesToIncludeInAAD: new Set(['attrOne', 'attrTwo']),
      });

      const encryptedAttributes = service.encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' }, // old object ID was not used in descriptor during encryption
        attributes
      );
      expect(encryptedAttributes).toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: expect.not.stringMatching(/^three$/),
      });

      const mockUser = mockAuthenticatedUser();
      await expect(
        service.decryptAttributes(
          { type: 'known-type-1', id: 'object-id', namespace: undefined },
          encryptedAttributes,
          { user: mockUser, isTypeBeingConverted: true, originId: 'old-object-id' }
        )
      ).resolves.toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: 'three',
      });
      expect(mockNodeCrypto.decrypt).toHaveBeenCalledTimes(2);
      expect(mockNodeCrypto.decrypt).toHaveBeenNthCalledWith(
        1, // first attempted to decrypt with the old object ID in the descriptor (fail)
        expect.anything(),
        `["known-type-1","old-object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
      expect(mockNodeCrypto.decrypt).toHaveBeenNthCalledWith(
        2, // then attempted to decrypt with the current object ID in the descriptor (success)
        expect.anything(),
        `["known-type-1","object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
    });

    it('retries decryption without namespace *and* without originId (old object ID)', async () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrThree']),
        attributesToIncludeInAAD: new Set(['attrOne', 'attrTwo']),
      });

      const encryptedAttributes = service.encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' }, // namespace and old object ID were not used in descriptor during encryption
        attributes
      );
      expect(encryptedAttributes).toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: expect.not.stringMatching(/^three$/),
      });

      const mockUser = mockAuthenticatedUser();
      await expect(
        service.decryptAttributes(
          { type: 'known-type-1', id: 'object-id', namespace: 'object-ns' },
          encryptedAttributes,
          { user: mockUser, isTypeBeingConverted: true, originId: 'old-object-id' }
        )
      ).resolves.toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: 'three',
      });
      expect(mockNodeCrypto.decrypt).toHaveBeenCalledTimes(4);
      expect(mockNodeCrypto.decrypt).toHaveBeenNthCalledWith(
        1, // first attempted to decrypt with the old object ID and namespace in the descriptor (fail)
        expect.anything(),
        `["object-ns","known-type-1","old-object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
      expect(mockNodeCrypto.decrypt).toHaveBeenNthCalledWith(
        2, // then attempted to decrypt with the old object ID and no namespace in the descriptor (fail)
        expect.anything(),
        `["known-type-1","old-object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
      expect(mockNodeCrypto.decrypt).toHaveBeenNthCalledWith(
        3, // first attempted to decrypt with the current object ID and namespace in the descriptor (fail)
        expect.anything(),
        `["object-ns","known-type-1","object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
      expect(mockNodeCrypto.decrypt).toHaveBeenNthCalledWith(
        4, // then attempted to decrypt with the current object ID and no namespace in the descriptor (success)
        expect.anything(),
        `["known-type-1","object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
    });
  });

  it('decrypts even if no attributes are included into AAD', async () => {
    const attributes = { attrOne: 'one', attrThree: 'three' };
    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree']),
    });

    const encryptedAttributes = await service.encryptAttributes(
      { type: 'known-type-1', id: 'object-id' },
      attributes
    );
    expect(encryptedAttributes).toEqual({
      attrOne: expect.not.stringMatching(/^one$/),
      attrThree: expect.not.stringMatching(/^three$/),
    });

    const mockUser = mockAuthenticatedUser();
    await expect(
      service.decryptAttributes({ type: 'known-type-1', id: 'object-id' }, encryptedAttributes, {
        user: mockUser,
      })
    ).resolves.toEqual({
      attrOne: 'one',
      attrThree: 'three',
    });
  });

  it('decrypts non-string attributes and restores their original type', async () => {
    const attributes = {
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
      attrFour: null,
      attrFive: { nested: 'five' },
      attrSix: 6,
    };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree', 'attrFour', 'attrFive', 'attrSix']),
    });

    const encryptedAttributes = await service.encryptAttributes(
      { type: 'known-type-1', id: 'object-id' },
      attributes
    );
    expect(encryptedAttributes).toEqual({
      attrOne: expect.not.stringMatching(/^one$/),
      attrTwo: 'two',
      attrThree: expect.not.stringMatching(/^three$/),
      attrFour: null,
      attrFive: expect.any(String),
      attrSix: expect.any(String),
    });

    const mockUser = mockAuthenticatedUser();
    await expect(
      service.decryptAttributes({ type: 'known-type-1', id: 'object-id' }, encryptedAttributes, {
        user: mockUser,
      })
    ).resolves.toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
      attrFour: null,
      attrFive: { nested: 'five' },
      attrSix: 6,
    });
  });

  describe('decryption failures', () => {
    let encryptedAttributes: Record<string, string>;
    beforeEach(async () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrThree']),
        attributesToIncludeInAAD: new Set(['attrOne', 'attrTwo']),
      });

      service.registerType({
        type: 'known-type-2',
        attributesToEncrypt: new Set(['attrThree']),
        attributesToIncludeInAAD: new Set(['attrOne', 'attrTwo']),
      });

      encryptedAttributes = await service.encryptAttributes(
        { type: 'known-type-1', id: 'object-id' },
        attributes
      );
    });

    it('fails to decrypt if not all attributes that contribute to AAD are present', async () => {
      const attributesWithoutAttr = { attrTwo: 'two', attrThree: encryptedAttributes.attrThree };
      const mockUser = mockAuthenticatedUser();
      await expect(
        service.decryptAttributes(
          { type: 'known-type-1', id: 'object-id' },
          attributesWithoutAttr,
          { user: mockUser }
        )
      ).rejects.toThrow(EncryptionError);
    });

    it('fails to decrypt if ID does not match', async () => {
      const mockUser = mockAuthenticatedUser();
      await expect(
        service.decryptAttributes({ type: 'known-type-1', id: 'object-id*' }, encryptedAttributes, {
          user: mockUser,
        })
      ).rejects.toThrow(EncryptionError);
    });

    it('fails to decrypt if type does not match', async () => {
      const mockUser = mockAuthenticatedUser();
      await expect(
        service.decryptAttributes({ type: 'known-type-2', id: 'object-id' }, encryptedAttributes, {
          user: mockUser,
        })
      ).rejects.toThrow(EncryptionError);
    });

    it('fails to decrypt if namespace does not match', async () => {
      encryptedAttributes = await service.encryptAttributes(
        { type: 'known-type-1', id: 'object-id', namespace: 'object-ns' },
        { attrOne: 'one', attrTwo: 'two', attrThree: 'three' }
      );

      const mockUser = mockAuthenticatedUser();
      await expect(
        service.decryptAttributes(
          { type: 'known-type-1', id: 'object-id', namespace: 'object-NS' },
          encryptedAttributes,
          { user: mockUser }
        )
      ).rejects.toThrow(EncryptionError);
    });

    it('fails to decrypt if namespace is expected, but is not provided', async () => {
      encryptedAttributes = await service.encryptAttributes(
        { type: 'known-type-1', id: 'object-id', namespace: 'object-ns' },
        { attrOne: 'one', attrTwo: 'two', attrThree: 'three' }
      );

      const mockUser = mockAuthenticatedUser();
      await expect(
        service.decryptAttributes({ type: 'known-type-1', id: 'object-id' }, encryptedAttributes, {
          user: mockUser,
        })
      ).rejects.toThrow(EncryptionError);
    });

    it('fails if retry decryption without namespace is not correct', async () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      encryptedAttributes = service.encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id', namespace: 'some-other-ns' },
        attributes
      );
      expect(encryptedAttributes).toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: expect.not.stringMatching(/^three$/),
      });

      const mockUser = mockAuthenticatedUser();
      await expect(() =>
        service.decryptAttributes(
          { type: 'known-type-1', id: 'object-id', namespace: 'object-ns' },
          encryptedAttributes,
          { user: mockUser, isTypeBeingConverted: true }
        )
      ).rejects.toThrow(EncryptionError);
      expect(mockNodeCrypto.decrypt).toHaveBeenCalledTimes(2);
      expect(mockNodeCrypto.decrypt).toHaveBeenNthCalledWith(
        1, // first attempted to decrypt with the namespace in the descriptor (fail)
        expect.anything(),
        `["object-ns","known-type-1","object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
      expect(mockNodeCrypto.decrypt).toHaveBeenNthCalledWith(
        2, // then attempted to decrypt without the namespace in the descriptor (fail)
        expect.anything(),
        `["known-type-1","object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
    });

    it('fails to decrypt if encrypted attribute is defined, but not a string', async () => {
      const mockUser = mockAuthenticatedUser();
      await expect(
        service.decryptAttributes(
          { type: 'known-type-1', id: 'object-id' },
          { ...encryptedAttributes, attrThree: 2 },
          { user: mockUser }
        )
      ).rejects.toThrow('Encrypted "attrThree" attribute should be a string, but found number');
      expect(mockLogger.error).toHaveBeenCalledTimes(1);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Failed to decrypt attribute "attrThree" of saved object "known-type-1,object-id": Encrypted "attrThree" attribute should be a string, but found number'
      );
    });

    it('fails to decrypt if encrypted attribute is not correct', async () => {
      const mockUser = mockAuthenticatedUser();
      await expect(
        service.decryptAttributes(
          { type: 'known-type-1', id: 'object-id' },
          { ...encryptedAttributes, attrThree: 'some-unknown-string' },
          { user: mockUser }
        )
      ).rejects.toThrow(EncryptionError);
    });

    it('fails to decrypt if the AAD attribute has changed', async () => {
      const mockUser = mockAuthenticatedUser();
      await expect(
        service.decryptAttributes(
          { type: 'known-type-1', id: 'object-id' },
          { ...encryptedAttributes, attrOne: 'oNe' },
          { user: mockUser }
        )
      ).rejects.toThrow(EncryptionError);
    });

    it('fails if encrypted with another encryption key', async () => {
      service = new EncryptedSavedObjectsService({
        primaryCrypto: nodeCrypto({ encryptionKey: 'encryption-key-abc*' }),
        logger: loggingSystemMock.create().get(),
      });

      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrThree']),
      });

      const mockUser = mockAuthenticatedUser();
      await expect(
        service.decryptAttributes({ type: 'known-type-1', id: 'object-id' }, encryptedAttributes, {
          user: mockUser,
        })
      ).rejects.toThrow(EncryptionError);
    });
  });

  describe('with decryption only keys', () => {
    function getService(primaryCrypto: Crypto, decryptionOnlyCryptos?: Readonly<Crypto[]>) {
      const esoService = new EncryptedSavedObjectsService({
        primaryCrypto,
        decryptionOnlyCryptos,
        logger: loggingSystemMock.create().get(),
      });

      esoService.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrOne', 'attrThree', 'attrFour']),
      });

      return esoService;
    }

    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null };

    let decryptionOnlyCryptoOne: jest.Mocked<Crypto>;
    let decryptionOnlyCryptoTwo: jest.Mocked<Crypto>;
    beforeEach(() => {
      decryptionOnlyCryptoOne = createNodeCryptMock('old-key-one');
      decryptionOnlyCryptoTwo = createNodeCryptMock('old-key-two');

      service = getService(mockNodeCrypto, [decryptionOnlyCryptoOne, decryptionOnlyCryptoTwo]);
    });

    it('does not use decryption only keys if we can decrypt using primary key', async () => {
      const encryptedAttributes = await service.encryptAttributes(
        { type: 'known-type-1', id: 'object-id' },
        attributes
      );

      await expect(
        service.decryptAttributes({ type: 'known-type-1', id: 'object-id' }, encryptedAttributes)
      ).resolves.toEqual({ attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null });

      expect(decryptionOnlyCryptoOne.decrypt).not.toHaveBeenCalled();
      expect(decryptionOnlyCryptoTwo.decrypt).not.toHaveBeenCalled();
    });

    it('uses decryption only keys if cannot decrypt using primary key', async () => {
      const encryptedAttributes = await getService(decryptionOnlyCryptoOne).encryptAttributes(
        { type: 'known-type-1', id: 'object-id' },
        attributes
      );

      await expect(
        service.decryptAttributes({ type: 'known-type-1', id: 'object-id' }, encryptedAttributes)
      ).resolves.toEqual({ attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null });

      // One call per attributes, we have 2 of them.
      expect(mockNodeCrypto.decrypt).toHaveBeenCalledTimes(2);
      expect(decryptionOnlyCryptoOne.decrypt).toHaveBeenCalledTimes(2);
      expect(decryptionOnlyCryptoTwo.decrypt).not.toHaveBeenCalled();
    });

    it('uses all available decryption only keys if needed', async () => {
      const encryptedAttributes = await getService(decryptionOnlyCryptoTwo).encryptAttributes(
        { type: 'known-type-1', id: 'object-id' },
        attributes
      );

      await expect(
        service.decryptAttributes({ type: 'known-type-1', id: 'object-id' }, encryptedAttributes)
      ).resolves.toEqual({ attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null });

      // One call per attributes, we have 2 of them.
      expect(mockNodeCrypto.decrypt).toHaveBeenCalledTimes(2);
      expect(decryptionOnlyCryptoOne.decrypt).toHaveBeenCalledTimes(2);
      expect(decryptionOnlyCryptoTwo.decrypt).toHaveBeenCalledTimes(2);
    });

    it('does not use primary encryption key if `omitPrimaryEncryptionKey` is specified', async () => {
      const encryptedAttributes = await getService(decryptionOnlyCryptoOne).encryptAttributes(
        { type: 'known-type-1', id: 'object-id' },
        attributes
      );

      await expect(
        service.decryptAttributes({ type: 'known-type-1', id: 'object-id' }, encryptedAttributes, {
          omitPrimaryEncryptionKey: true,
        })
      ).resolves.toEqual({ attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null });

      // One call per attributes, we have 2 of them.
      expect(mockNodeCrypto.decrypt).not.toHaveBeenCalled();
      expect(decryptionOnlyCryptoOne.decrypt).toHaveBeenCalledTimes(2);
      expect(decryptionOnlyCryptoTwo.decrypt).not.toHaveBeenCalled();
    });
  });

  describe('without encryption key', () => {
    beforeEach(() => {
      service = new EncryptedSavedObjectsService({
        logger: loggingSystemMock.create().get(),
      });
    });

    it('does not fail if none of attributes are supposed to be decrypted', async () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service = new EncryptedSavedObjectsService({
        decryptionOnlyCryptos: [],
        logger: loggingSystemMock.create().get(),
      });
      service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set(['attrFour']) });

      await expect(
        service.decryptAttributes({ type: 'known-type-1', id: 'object-id' }, attributes)
      ).resolves.toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: 'three',
      });
    });

    it('does not fail if can decrypt attributes with decryption only keys', async () => {
      const decryptionOnlyCryptoOne = createNodeCryptMock('old-key-one');
      decryptionOnlyCryptoOne.decrypt.mockImplementation(
        async (encryptedOutput: string | Buffer, aad?: string) => `${encryptedOutput}||${aad}`
      );

      service = new EncryptedSavedObjectsService({
        decryptionOnlyCryptos: [decryptionOnlyCryptoOne],
        logger: loggingSystemMock.create().get(),
      });
      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrOne', 'attrThree', 'attrFour']),
        attributesToIncludeInAAD: new Set(['attrTwo']),
      });

      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null };
      await expect(
        service.decryptAttributes({ type: 'known-type-1', id: 'object-id' }, attributes)
      ).resolves.toEqual({
        attrOne: 'one||["known-type-1","object-id",{"attrTwo":"two"}]',
        attrTwo: 'two',
        attrThree: 'three||["known-type-1","object-id",{"attrTwo":"two"}]',
        attrFour: null,
      });
    });

    it('fails if needs to decrypt any attribute', async () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set(['attrOne']) });

      const mockUser = mockAuthenticatedUser();
      await expect(
        service.decryptAttributes({ type: 'known-type-1', id: 'object-id' }, attributes, {
          user: mockUser,
        })
      ).rejects.toThrow(EncryptionError);
    });
  });
});

describe('#encryptAttributesSync', () => {
  beforeEach(() => {
    mockNodeCrypto.encryptSync.mockImplementation(
      (valueToEncrypt, aad) => `|${valueToEncrypt}|${aad}|`
    );

    service = new EncryptedSavedObjectsService({
      primaryCrypto: mockNodeCrypto,
      logger: loggingSystemMock.create().get(),
    });
  });

  it('does not encrypt attributes that are not supposed to be encrypted', () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };
    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrFour']),
    });
    expect(
      service.encryptAttributesSync({ type: 'known-type-1', id: 'object-id' }, attributes)
    ).toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  it('encrypts only attributes that are supposed to be encrypted', () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null };
    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree', 'attrFour']),
      attributesToIncludeInAAD: new Set(['attrTwo']),
    });

    expect(
      service.encryptAttributesSync({ type: 'known-type-1', id: 'object-id' }, attributes)
    ).toEqual({
      attrOne: '|one|["known-type-1","object-id",{"attrTwo":"two"}]|',
      attrTwo: 'two',
      attrThree: '|three|["known-type-1","object-id",{"attrTwo":"two"}]|',
      attrFour: null,
    });
  });

  it('encrypts only using primary crypto', async () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null };

    const decryptionOnlyCrypto = createNodeCryptMock('some-key');
    service = new EncryptedSavedObjectsService({
      primaryCrypto: mockNodeCrypto,
      decryptionOnlyCryptos: [decryptionOnlyCrypto],
      logger: loggingSystemMock.create().get(),
    });
    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree', 'attrFour']),
      attributesToIncludeInAAD: new Set(['attrTwo']),
    });

    expect(
      service.encryptAttributesSync({ type: 'known-type-1', id: 'object-id' }, attributes)
    ).toEqual({
      attrOne: '|one|["known-type-1","object-id",{"attrTwo":"two"}]|',
      attrTwo: 'two',
      attrThree: '|three|["known-type-1","object-id",{"attrTwo":"two"}]|',
      attrFour: null,
    });

    expect(decryptionOnlyCrypto.encrypt).not.toHaveBeenCalled();
    expect(decryptionOnlyCrypto.encryptSync).not.toHaveBeenCalled();
  });

  it('encrypts only attributes that are supposed to be encrypted even if not all provided', () => {
    const attributes = { attrTwo: 'two', attrThree: 'three' };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree']),
      attributesToIncludeInAAD: new Set(['attrTwo']),
    });

    expect(
      service.encryptAttributesSync({ type: 'known-type-1', id: 'object-id' }, attributes)
    ).toEqual({
      attrTwo: 'two',
      attrThree: '|three|["known-type-1","object-id",{"attrTwo":"two"}]|',
    });
  });

  it('includes `namespace` into AAD if provided', () => {
    const attributes = { attrTwo: 'two', attrThree: 'three' };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree']),
      attributesToIncludeInAAD: new Set(['attrTwo']),
    });

    expect(
      service.encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id', namespace: 'object-ns' },
        attributes
      )
    ).toEqual({
      attrTwo: 'two',
      attrThree: '|three|["object-ns","known-type-1","object-id",{"attrTwo":"two"}]|',
    });
  });

  it('does not include specified attributes to AAD', () => {
    const knownType1attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };
    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrThree']),
      attributesToIncludeInAAD: new Set(['attrOne', 'attrTwo']),
    });

    const knownType2attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };
    service.registerType({
      type: 'known-type-2',
      attributesToEncrypt: new Set(['attrThree']),
      attributesToIncludeInAAD: new Set(['attrOne']),
    });

    expect(
      service.encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id-1' },
        knownType1attributes
      )
    ).toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: '|three|["known-type-1","object-id-1",{"attrOne":"one","attrTwo":"two"}]|',
    });
    expect(
      service.encryptAttributesSync(
        { type: 'known-type-2', id: 'object-id-2' },
        knownType2attributes
      )
    ).toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: '|three|["known-type-2","object-id-2",{"attrOne":"one"}]|',
    });
  });

  it('encrypts even if no attributes are included into AAD', () => {
    const attributes = { attrOne: 'one', attrThree: 'three' };
    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree']),
    });

    expect(
      service.encryptAttributesSync({ type: 'known-type-1', id: 'object-id-1' }, attributes)
    ).toEqual({
      attrOne: '|one|["known-type-1","object-id-1",{}]|',
      attrThree: '|three|["known-type-1","object-id-1",{}]|',
    });
  });

  it('fails if encryption of any attribute fails', () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };
    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree']),
    });

    mockNodeCrypto.encryptSync
      .mockImplementationOnce(() => 'Successfully encrypted attrOne')
      .mockImplementationOnce(() => {
        throw new Error('Something went wrong with attrThree...');
      });

    expect(() =>
      service.encryptAttributesSync({ type: 'known-type-1', id: 'object-id' }, attributes)
    ).toThrow(EncryptionError);

    expect(attributes).toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  describe('without encryption key', () => {
    beforeEach(() => {
      service = new EncryptedSavedObjectsService({
        logger: loggingSystemMock.create().get(),
      });
    });

    it('does not fail if none of attributes are supposed to be encrypted', () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set(['attrFour']) });

      expect(
        service.encryptAttributesSync({ type: 'known-type-1', id: 'object-id' }, attributes)
      ).toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: 'three',
      });
    });

    it('fails if needs to encrypt any attribute', () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };
      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrOne', 'attrThree']),
      });

      const mockUser = mockAuthenticatedUser();
      expect(() =>
        service.encryptAttributesSync({ type: 'known-type-1', id: 'object-id' }, attributes, {
          user: mockUser,
        })
      ).toThrow(EncryptionError);

      expect(attributes).toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: 'three',
      });
    });
  });
});

describe('#decryptAttributesSync', () => {
  it('does not decrypt attributes that are not supposed to be decrypted', () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrFour']),
    });

    expect(
      service.decryptAttributesSync({ type: 'known-type-1', id: 'object-id' }, attributes)
    ).toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  it('decrypts only attributes that are supposed to be decrypted', () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree', 'attrFour']),
    });

    const encryptedAttributes = service.encryptAttributesSync(
      { type: 'known-type-1', id: 'object-id' },
      attributes
    );
    expect(encryptedAttributes).toEqual({
      attrOne: expect.not.stringMatching(/^one$/),
      attrTwo: 'two',
      attrThree: expect.not.stringMatching(/^three$/),
      attrFour: null,
    });

    expect(
      service.decryptAttributesSync({ type: 'known-type-1', id: 'object-id' }, encryptedAttributes)
    ).toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
      attrFour: null,
    });
  });

  it('decrypts only attributes that are supposed to be encrypted even if not all provided', () => {
    const attributes = { attrTwo: 'two', attrThree: 'three' };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree']),
    });

    const encryptedAttributes = service.encryptAttributesSync(
      { type: 'known-type-1', id: 'object-id' },
      attributes
    );
    expect(encryptedAttributes).toEqual({
      attrTwo: 'two',
      attrThree: expect.not.stringMatching(/^three$/),
    });

    expect(
      service.decryptAttributesSync({ type: 'known-type-1', id: 'object-id' }, encryptedAttributes)
    ).toEqual({
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  it('decrypts if all attributes that contribute to AAD are present', () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrThree']),
      attributesToIncludeInAAD: new Set(['attrTwo']),
    });

    const encryptedAttributes = service.encryptAttributesSync(
      { type: 'known-type-1', id: 'object-id' },
      attributes
    );
    expect(encryptedAttributes).toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: expect.not.stringMatching(/^three$/),
    });

    const attributesWithoutAttr = { attrTwo: 'two', attrThree: encryptedAttributes.attrThree };

    expect(
      service.decryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' },
        attributesWithoutAttr
      )
    ).toEqual({
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  it('decrypts even if attributes in AAD are defined in a different order', () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrThree']),
    });

    const encryptedAttributes = service.encryptAttributesSync(
      { type: 'known-type-1', id: 'object-id' },
      attributes
    );
    expect(encryptedAttributes).toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: expect.not.stringMatching(/^three$/),
    });

    const attributesInDifferentOrder = {
      attrThree: encryptedAttributes.attrThree,
      attrTwo: 'two',
      attrOne: 'one',
    };

    expect(
      service.decryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' },
        attributesInDifferentOrder
      )
    ).toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  it('decrypts if correct namespace is provided', () => {
    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrThree']),
    });

    const encryptedAttributes = service.encryptAttributesSync(
      { type: 'known-type-1', id: 'object-id', namespace: 'object-ns' },
      attributes
    );
    expect(encryptedAttributes).toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: expect.not.stringMatching(/^three$/),
    });

    expect(
      service.decryptAttributesSync(
        { type: 'known-type-1', id: 'object-id', namespace: 'object-ns' },
        encryptedAttributes
      )
    ).toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
    });
  });

  describe('with isTypeBeingConverted option', () => {
    it('retries decryption without namespace', () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrThree']),
        attributesToIncludeInAAD: new Set(['attrOne', 'attrTwo']),
      });

      const encryptedAttributes = service.encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' }, // namespace was not included in descriptor during encryption
        attributes
      );
      expect(encryptedAttributes).toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: expect.not.stringMatching(/^three$/),
      });

      const mockUser = mockAuthenticatedUser();
      expect(
        service.decryptAttributesSync(
          { type: 'known-type-1', id: 'object-id', namespace: 'object-ns' },
          encryptedAttributes,
          { user: mockUser, isTypeBeingConverted: true }
        )
      ).toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: 'three',
      });
      expect(mockNodeCrypto.decryptSync).toHaveBeenCalledTimes(2);
      expect(mockNodeCrypto.decryptSync).toHaveBeenNthCalledWith(
        1, // first attempted to decrypt with the namespace in the descriptor (fail)
        expect.anything(),
        `["object-ns","known-type-1","object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
      expect(mockNodeCrypto.decryptSync).toHaveBeenNthCalledWith(
        2, // then attempted to decrypt without the namespace in the descriptor (success)
        expect.anything(),
        `["known-type-1","object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
    });

    it('retries decryption without originId (old object ID)', () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrThree']),
        attributesToIncludeInAAD: new Set(['attrOne', 'attrTwo']),
      });

      const encryptedAttributes = service.encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' }, // old object ID was not used in descriptor during encryption
        attributes
      );
      expect(encryptedAttributes).toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: expect.not.stringMatching(/^three$/),
      });

      const mockUser = mockAuthenticatedUser();
      expect(
        service.decryptAttributesSync(
          { type: 'known-type-1', id: 'object-id', namespace: undefined },
          encryptedAttributes,
          { user: mockUser, isTypeBeingConverted: true, originId: 'old-object-id' }
        )
      ).toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: 'three',
      });
      expect(mockNodeCrypto.decryptSync).toHaveBeenCalledTimes(2);
      expect(mockNodeCrypto.decryptSync).toHaveBeenNthCalledWith(
        1, // first attempted to decrypt with the old object ID in the descriptor (fail)
        expect.anything(),
        `["known-type-1","old-object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
      expect(mockNodeCrypto.decryptSync).toHaveBeenNthCalledWith(
        2, // then attempted to decrypt with the current object ID in the descriptor (success)
        expect.anything(),
        `["known-type-1","object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
    });

    it('retries decryption without namespace *and* without originId (old object ID)', () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrThree']),
        attributesToIncludeInAAD: new Set(['attrOne', 'attrTwo']),
      });

      const encryptedAttributes = service.encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' }, // namespace and old object ID were not used in descriptor during encryption
        attributes
      );
      expect(encryptedAttributes).toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: expect.not.stringMatching(/^three$/),
      });

      const mockUser = mockAuthenticatedUser();
      expect(
        service.decryptAttributesSync(
          { type: 'known-type-1', id: 'object-id', namespace: 'object-ns' },
          encryptedAttributes,
          { user: mockUser, isTypeBeingConverted: true, originId: 'old-object-id' }
        )
      ).toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: 'three',
      });
      expect(mockNodeCrypto.decryptSync).toHaveBeenCalledTimes(4);
      expect(mockNodeCrypto.decryptSync).toHaveBeenNthCalledWith(
        1, // first attempted to decrypt with the old object ID and namespace in the descriptor (fail)
        expect.anything(),
        `["object-ns","known-type-1","old-object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
      expect(mockNodeCrypto.decryptSync).toHaveBeenNthCalledWith(
        2, // then attempted to decrypt with the old object ID and no namespace in the descriptor (fail)
        expect.anything(),
        `["known-type-1","old-object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
      expect(mockNodeCrypto.decryptSync).toHaveBeenNthCalledWith(
        3, // first attempted to decrypt with the current object ID and namespace in the descriptor (fail)
        expect.anything(),
        `["object-ns","known-type-1","object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
      expect(mockNodeCrypto.decryptSync).toHaveBeenNthCalledWith(
        4, // then attempted to decrypt with the current object ID and no namespace in the descriptor (success)
        expect.anything(),
        `["known-type-1","object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
    });
  });

  it('decrypts even if no attributes are included into AAD', () => {
    const attributes = { attrOne: 'one', attrThree: 'three' };
    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree']),
    });

    const encryptedAttributes = service.encryptAttributesSync(
      { type: 'known-type-1', id: 'object-id' },
      attributes
    );
    expect(encryptedAttributes).toEqual({
      attrOne: expect.not.stringMatching(/^one$/),
      attrThree: expect.not.stringMatching(/^three$/),
    });

    expect(
      service.decryptAttributesSync({ type: 'known-type-1', id: 'object-id' }, encryptedAttributes)
    ).toEqual({
      attrOne: 'one',
      attrThree: 'three',
    });
  });

  it('decrypts non-string attributes and restores their original type', () => {
    const attributes = {
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
      attrFour: null,
      attrFive: { nested: 'five' },
      attrSix: 6,
    };

    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrOne', 'attrThree', 'attrFour', 'attrFive', 'attrSix']),
    });

    const encryptedAttributes = service.encryptAttributesSync(
      { type: 'known-type-1', id: 'object-id' },
      attributes
    );
    expect(encryptedAttributes).toEqual({
      attrOne: expect.not.stringMatching(/^one$/),
      attrTwo: 'two',
      attrThree: expect.not.stringMatching(/^three$/),
      attrFour: null,
      attrFive: expect.any(String),
      attrSix: expect.any(String),
    });

    expect(
      service.decryptAttributesSync({ type: 'known-type-1', id: 'object-id' }, encryptedAttributes)
    ).toEqual({
      attrOne: 'one',
      attrTwo: 'two',
      attrThree: 'three',
      attrFour: null,
      attrFive: { nested: 'five' },
      attrSix: 6,
    });
  });

  describe('decryption failures', () => {
    let encryptedAttributes: Record<string, string>;

    const type1 = {
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attrThree']),
      attributesToIncludeInAAD: new Set(['attrOne', 'attrTwo']),
    };

    const type2 = {
      type: 'known-type-2',
      attributesToEncrypt: new Set(['attrThree']),
      attributesToIncludeInAAD: new Set(['attrOne', 'attrTwo']),
    };

    beforeEach(() => {
      service.registerType(type1);
      service.registerType(type2);

      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      encryptedAttributes = service.encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' },
        attributes
      );
    });

    it('fails to decrypt if not all attributes that contribute to AAD are present', () => {
      const attributesWithoutAttr = { attrTwo: 'two', attrThree: encryptedAttributes.attrThree };
      expect(() =>
        service.decryptAttributesSync(
          { type: 'known-type-1', id: 'object-id' },
          attributesWithoutAttr
        )
      ).toThrow(EncryptionError);
    });

    it('fails to decrypt if ID does not match', () => {
      expect(() =>
        service.decryptAttributesSync(
          { type: 'known-type-1', id: 'object-id*' },
          encryptedAttributes
        )
      ).toThrow(EncryptionError);
    });

    it('fails to decrypt if type does not match', () => {
      expect(() =>
        service.decryptAttributesSync(
          { type: 'known-type-2', id: 'object-id' },
          encryptedAttributes
        )
      ).toThrow(EncryptionError);
    });

    it('fails to decrypt if namespace does not match', () => {
      encryptedAttributes = service.encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id', namespace: 'object-ns' },
        { attrOne: 'one', attrTwo: 'two', attrThree: 'three' }
      );

      expect(() =>
        service.decryptAttributesSync(
          { type: 'known-type-1', id: 'object-id', namespace: 'object-NS' },
          encryptedAttributes
        )
      ).toThrow(EncryptionError);
    });

    it('fails to decrypt if namespace is expected, but is not provided', () => {
      encryptedAttributes = service.encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id', namespace: 'object-ns' },
        { attrOne: 'one', attrTwo: 'two', attrThree: 'three' }
      );

      expect(() =>
        service.decryptAttributesSync(
          { type: 'known-type-1', id: 'object-id' },
          encryptedAttributes
        )
      ).toThrow(EncryptionError);
    });

    it('fails if retry decryption without namespace is not correct', () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      encryptedAttributes = service.encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id', namespace: 'some-other-ns' },
        attributes
      );
      expect(encryptedAttributes).toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: expect.not.stringMatching(/^three$/),
      });

      const mockUser = mockAuthenticatedUser();
      expect(() =>
        service.decryptAttributesSync(
          { type: 'known-type-1', id: 'object-id', namespace: 'object-ns' },
          encryptedAttributes,
          { user: mockUser, isTypeBeingConverted: true }
        )
      ).toThrow(EncryptionError);
      expect(mockNodeCrypto.decryptSync).toHaveBeenCalledTimes(2);
      expect(mockNodeCrypto.decryptSync).toHaveBeenNthCalledWith(
        1, // first attempted to decrypt with the namespace in the descriptor (fail)
        expect.anything(),
        `["object-ns","known-type-1","object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
      expect(mockNodeCrypto.decryptSync).toHaveBeenNthCalledWith(
        2, // then attempted to decrypt without the namespace in the descriptor (fail)
        expect.anything(),
        `["known-type-1","object-id",{"attrOne":"one","attrTwo":"two"}]`
      );
    });

    it('fails to decrypt if encrypted attribute is defined, but not a string', () => {
      expect(() =>
        service.decryptAttributesSync(
          { type: 'known-type-1', id: 'object-id' },
          {
            ...encryptedAttributes,
            attrThree: 2,
          }
        )
      ).toThrow('Encrypted "attrThree" attribute should be a string, but found number');
      expect(mockLogger.error).toHaveBeenCalledTimes(1);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Failed to decrypt attribute "attrThree" of saved object "known-type-1,object-id": Encrypted "attrThree" attribute should be a string, but found number'
      );
    });

    it('fails to decrypt if encrypted attribute is not correct', () => {
      expect(() =>
        service.decryptAttributesSync(
          { type: 'known-type-1', id: 'object-id' },
          {
            ...encryptedAttributes,
            attrThree: 'some-unknown-string',
          }
        )
      ).toThrow(EncryptionError);
    });

    it('fails to decrypt if the AAD attribute has changed', () => {
      expect(() =>
        service.decryptAttributesSync(
          { type: 'known-type-1', id: 'object-id' },
          {
            ...encryptedAttributes,
            attrOne: 'oNe',
          }
        )
      ).toThrow(EncryptionError);
    });

    it('fails if encrypted with another encryption key', () => {
      service = new EncryptedSavedObjectsService({
        primaryCrypto: nodeCrypto({ encryptionKey: 'encryption-key-abc*' }),
        logger: loggingSystemMock.create().get(),
      });

      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrThree']),
      });

      expect(() =>
        service.decryptAttributesSync(
          { type: 'known-type-1', id: 'object-id' },
          encryptedAttributes
        )
      ).toThrow(EncryptionError);
    });
  });

  describe('with decryption only keys', () => {
    function getService(primaryCrypto: Crypto, decryptionOnlyCryptos?: Readonly<Crypto[]>) {
      const esoService = new EncryptedSavedObjectsService({
        primaryCrypto,
        decryptionOnlyCryptos,
        logger: loggingSystemMock.create().get(),
      });

      esoService.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrOne', 'attrThree', 'attrFour']),
      });

      return esoService;
    }

    const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null };

    let decryptionOnlyCryptoOne: jest.Mocked<Crypto>;
    let decryptionOnlyCryptoTwo: jest.Mocked<Crypto>;
    beforeEach(() => {
      decryptionOnlyCryptoOne = createNodeCryptMock('old-key-one');
      decryptionOnlyCryptoTwo = createNodeCryptMock('old-key-two');

      service = getService(mockNodeCrypto, [decryptionOnlyCryptoOne, decryptionOnlyCryptoTwo]);
    });

    it('does not use decryption only keys if we can decrypt using primary key', () => {
      const encryptedAttributes = service.encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' },
        attributes
      );

      expect(
        service.decryptAttributesSync(
          { type: 'known-type-1', id: 'object-id' },
          encryptedAttributes
        )
      ).toEqual({ attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null });

      expect(decryptionOnlyCryptoOne.decryptSync).not.toHaveBeenCalled();
      expect(decryptionOnlyCryptoTwo.decryptSync).not.toHaveBeenCalled();
    });

    it('uses decryption only keys if cannot decrypt using primary key', () => {
      const encryptedAttributes = getService(decryptionOnlyCryptoOne).encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' },
        attributes
      );

      expect(
        service.decryptAttributesSync(
          { type: 'known-type-1', id: 'object-id' },
          encryptedAttributes
        )
      ).toEqual({ attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null });

      // One call per attributes, we have 2 of them.
      expect(mockNodeCrypto.decryptSync).toHaveBeenCalledTimes(2);
      expect(decryptionOnlyCryptoOne.decryptSync).toHaveBeenCalledTimes(2);
      expect(decryptionOnlyCryptoTwo.decryptSync).not.toHaveBeenCalled();
    });

    it('uses all available decryption only keys if needed', () => {
      const encryptedAttributes = getService(decryptionOnlyCryptoTwo).encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' },
        attributes
      );

      expect(
        service.decryptAttributesSync(
          { type: 'known-type-1', id: 'object-id' },
          encryptedAttributes
        )
      ).toEqual({ attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null });

      // One call per attributes, we have 2 of them.
      expect(mockNodeCrypto.decryptSync).toHaveBeenCalledTimes(2);
      expect(decryptionOnlyCryptoOne.decryptSync).toHaveBeenCalledTimes(2);
      expect(decryptionOnlyCryptoTwo.decryptSync).toHaveBeenCalledTimes(2);
    });

    it('does not use primary encryption key if `omitPrimaryEncryptionKey` is specified', () => {
      const encryptedAttributes = getService(decryptionOnlyCryptoOne).encryptAttributesSync(
        { type: 'known-type-1', id: 'object-id' },
        attributes
      );

      expect(
        service.decryptAttributesSync(
          { type: 'known-type-1', id: 'object-id' },
          encryptedAttributes,
          { omitPrimaryEncryptionKey: true }
        )
      ).toEqual({ attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null });

      // One call per attributes, we have 2 of them.
      expect(mockNodeCrypto.decryptSync).not.toHaveBeenCalled();
      expect(decryptionOnlyCryptoOne.decryptSync).toHaveBeenCalledTimes(2);
      expect(decryptionOnlyCryptoTwo.decryptSync).not.toHaveBeenCalled();
    });
  });

  describe('without encryption key', () => {
    beforeEach(() => {
      service = new EncryptedSavedObjectsService({
        logger: loggingSystemMock.create().get(),
      });
    });

    it('does not fail if none of attributes are supposed to be decrypted', () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service = new EncryptedSavedObjectsService({
        decryptionOnlyCryptos: [],
        logger: loggingSystemMock.create().get(),
      });
      service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set(['attrFour']) });

      expect(
        service.decryptAttributesSync({ type: 'known-type-1', id: 'object-id' }, attributes)
      ).toEqual({
        attrOne: 'one',
        attrTwo: 'two',
        attrThree: 'three',
      });
    });

    it('does not fail if can decrypt attributes with decryption only keys', () => {
      const decryptionOnlyCryptoOne = createNodeCryptMock('old-key-one');
      decryptionOnlyCryptoOne.decryptSync.mockImplementation(
        (encryptedOutput: string | Buffer, aad?: string) => `${encryptedOutput}||${aad}`
      );

      service = new EncryptedSavedObjectsService({
        decryptionOnlyCryptos: [decryptionOnlyCryptoOne],
        logger: loggingSystemMock.create().get(),
      });
      service.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['attrOne', 'attrThree', 'attrFour']),
        attributesToIncludeInAAD: new Set(['attrTwo']),
      });

      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three', attrFour: null };
      expect(
        service.decryptAttributesSync({ type: 'known-type-1', id: 'object-id' }, attributes)
      ).toEqual({
        attrOne: 'one||["known-type-1","object-id",{"attrTwo":"two"}]',
        attrTwo: 'two',
        attrThree: 'three||["known-type-1","object-id",{"attrTwo":"two"}]',
        attrFour: null,
      });
    });

    it('fails if needs to decrypt any attribute', () => {
      const attributes = { attrOne: 'one', attrTwo: 'two', attrThree: 'three' };

      service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set(['attrOne']) });

      const mockUser = mockAuthenticatedUser();
      expect(() =>
        service.decryptAttributesSync({ type: 'known-type-1', id: 'object-id' }, attributes, {
          user: mockUser,
        })
      ).toThrow(EncryptionError);
    });
  });
});

describe('#shouldEnforceRandomId', () => {
  it('defaults to true if enforceRandomId is undefined', () => {
    service.registerType({ type: 'known-type-1', attributesToEncrypt: new Set(['attr']) });
    expect(service.shouldEnforceRandomId('known-type-1')).toBe(true);
  });
  it('should return the value of enforceRandomId if it is defined', () => {
    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['attr']),
      enforceRandomId: false,
    });
    service.registerType({
      type: 'known-type-2',
      attributesToEncrypt: new Set(['attr']),
      enforceRandomId: true,
    });
    expect(service.shouldEnforceRandomId('known-type-1')).toBe(false);
    expect(service.shouldEnforceRandomId('known-type-2')).toBe(true);
  });
});

describe('#__dangerousClone', () => {
  it('returns a new EncryptedSavedObjectsService instance', () => {
    const clone = service.__dangerousClone();
    expect(clone).toBeInstanceOf(EncryptedSavedObjectsService);
    expect(clone).not.toBe(service);
  });

  it('clones existing registered types from the original service', () => {
    service.registerType({
      type: 'existing-type',
      attributesToEncrypt: new Set(['password']),
    });

    const clone = service.__dangerousClone();
    expect(clone.isRegistered('existing-type')).toBe(true);
  });

  it('registers type registration overrides', () => {
    const clone = service.__dangerousClone([
      { type: 'override-type', attributesToEncrypt: new Set(['secret']) },
    ]);

    expect(clone.isRegistered('override-type')).toBe(true);
  });

  it('skips existing type registrations when override has matching type', () => {
    service.registerType({
      type: 'shared-type',
      attributesToEncrypt: new Set(['oldSecret']),
    });

    const clone = service.__dangerousClone([
      { type: 'shared-type', attributesToEncrypt: new Set(['newSecret']) },
    ]);

    expect(clone.isRegistered('shared-type')).toBe(true);
    const registeredTypes = clone.getRegisteredTypes();
    expect(registeredTypes.filter((t) => t === 'shared-type').length).toBe(1);
  });

  it('registers both overrides and non-conflicting existing types', () => {
    service.registerType({
      type: 'existing-type-1',
      attributesToEncrypt: new Set(['secret1']),
    });
    service.registerType({
      type: 'existing-type-2',
      attributesToEncrypt: new Set(['secret2']),
    });

    const clone = service.__dangerousClone([
      { type: 'override-type', attributesToEncrypt: new Set(['overrideSecret']) },
    ]);

    expect(clone.isRegistered('existing-type-1')).toBe(true);
    expect(clone.isRegistered('existing-type-2')).toBe(true);
    expect(clone.isRegistered('override-type')).toBe(true);
  });

  it('dangerously exposes string attributes from overrides', () => {
    const registerTypeSpy = jest.spyOn(EncryptedSavedObjectsService.prototype, 'registerType');

    service.__dangerousClone([
      {
        type: 'test-type',
        attributesToEncrypt: new Set(['secret', 'apiKey']),
      },
    ]);

    const registeredArgs = registerTypeSpy.mock.calls.find(([reg]) => reg.type === 'test-type');
    expect(registeredArgs).toBeDefined();
    const registeredAttrs = [...registeredArgs![0].attributesToEncrypt];
    expect(registeredAttrs).toEqual(
      expect.arrayContaining([
        { key: 'secret', dangerouslyExposeValue: true },
        { key: 'apiKey', dangerouslyExposeValue: true },
      ])
    );

    registerTypeSpy.mockRestore();
  });

  it('dangerously exposes object attributes without dangerouslyExposeValue from overrides', () => {
    const registerTypeSpy = jest.spyOn(EncryptedSavedObjectsService.prototype, 'registerType');

    service.__dangerousClone([
      {
        type: 'test-type',
        attributesToEncrypt: new Set([{ key: 'token' }, { key: 'password' }]),
      },
    ]);

    const registeredArgs = registerTypeSpy.mock.calls.find(([reg]) => reg.type === 'test-type');
    expect(registeredArgs).toBeDefined();
    const registeredAttrs = [...registeredArgs![0].attributesToEncrypt];
    expect(registeredAttrs).toEqual(
      expect.arrayContaining([
        { key: 'token', dangerouslyExposeValue: true },
        { key: 'password', dangerouslyExposeValue: true },
      ])
    );

    registerTypeSpy.mockRestore();
  });

  it('dangerously exposes attributes from existing registrations', () => {
    service.registerType({
      type: 'existing-type',
      attributesToEncrypt: new Set(['secret']),
    });

    const registerTypeSpy = jest.spyOn(EncryptedSavedObjectsService.prototype, 'registerType');

    service.__dangerousClone();

    const registeredArgs = registerTypeSpy.mock.calls.find(([reg]) => reg.type === 'existing-type');
    expect(registeredArgs).toBeDefined();
    const registeredAttrs = [...registeredArgs![0].attributesToEncrypt];
    expect(registeredAttrs).toEqual([{ key: 'secret', dangerouslyExposeValue: true }]);

    registerTypeSpy.mockRestore();
  });

  it('preserves dangerouslyExposeValue when already set to true', () => {
    const registerTypeSpy = jest.spyOn(EncryptedSavedObjectsService.prototype, 'registerType');

    service.__dangerousClone([
      {
        type: 'test-type',
        attributesToEncrypt: new Set([{ key: 'token', dangerouslyExposeValue: true }]),
      },
    ]);

    const registeredArgs = registerTypeSpy.mock.calls.find(([reg]) => reg.type === 'test-type');
    expect(registeredArgs).toBeDefined();
    const registeredAttrs = [...registeredArgs![0].attributesToEncrypt];
    expect(registeredAttrs).toEqual([{ key: 'token', dangerouslyExposeValue: true }]);

    registerTypeSpy.mockRestore();
  });

  it('sets dangerouslyExposeValue to true if it was already set to false', () => {
    const registerTypeSpy = jest.spyOn(EncryptedSavedObjectsService.prototype, 'registerType');

    service.__dangerousClone([
      {
        type: 'test-type',
        attributesToEncrypt: new Set([{ key: 'token', dangerouslyExposeValue: false }]),
      },
    ]);

    const registeredArgs = registerTypeSpy.mock.calls.find(([reg]) => reg.type === 'test-type');
    expect(registeredArgs).toBeDefined();
    const registeredAttrs = [...registeredArgs![0].attributesToEncrypt];
    expect(registeredAttrs).toEqual([{ key: 'token', dangerouslyExposeValue: true }]);

    registerTypeSpy.mockRestore();
  });

  it('clones without any overrides when called with no arguments', () => {
    service.registerType({
      type: 'type-a',
      attributesToEncrypt: new Set(['attr1']),
    });

    const clone = service.__dangerousClone();

    expect(clone.isRegistered('type-a')).toBe(true);
    expect(clone.getRegisteredTypes()).toEqual(['type-a']);
  });
});

describe('#hasSameAAD', () => {
  beforeEach(() => {
    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['secretOne', 'secretTwo']),
      attributesToIncludeInAAD: new Set(['aadOne', 'aadTwo']),
    });
  });

  const storedAttributes = {
    other: 'stored-other',
    aadOne: 'stored-one',
    aadTwo: { kind: 'stored-kind', nested: { key: 'stored-key' } },
    secretOne: 'stored-ciphertext-one',
    secretTwo: 'stored-ciphertext-two',
  };
  const { aadOne, ...storedAttributesWithoutAadOne } = storedAttributes;

  it('returns true for types that are not registered', () => {
    expect(service.hasSameAAD('unknown-type', storedAttributes, storedAttributes)).toBe(true);
    expect(
      service.hasSameAAD('unknown-type', storedAttributes, { ...storedAttributes, aadOne: 'x' })
    ).toBe(true);
  });

  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    ['the same object', storedAttributes, storedAttributes],
    ['a shallow copy', storedAttributes, { ...storedAttributes }],
    [
      'an attribute that is neither encrypted nor in AAD',
      storedAttributes,
      { ...storedAttributes, other: 'x' },
    ],
    [
      'the encrypted attributes',
      storedAttributes,
      { ...storedAttributes, secretOne: 'x', secretTwo: 'y' },
    ],
    [
      'a copy of an AAD attribute',
      storedAttributes,
      { ...storedAttributes, aadTwo: cloneDeep(storedAttributes.aadTwo) },
    ],
    [
      'the order of the keys of an AAD attribute',
      storedAttributes,
      { ...storedAttributes, aadTwo: { nested: { key: 'stored-key' }, kind: 'stored-kind' } },
    ],
    [
      'an AAD attribute that is absent in one and `undefined` in the other',
      storedAttributesWithoutAadOne,
      { ...storedAttributesWithoutAadOne, aadOne: undefined },
    ],
  ])('returns true if the versions only differ in %s', (_, attributes, otherAttributes) => {
    expect(service.hasSameAAD('known-type-1', attributes, otherAttributes)).toBe(true);
  });

  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    ['the value of an AAD attribute', storedAttributes, { ...storedAttributes, aadOne: 'x' }],
    ['an AAD attribute that is `null`', storedAttributes, { ...storedAttributes, aadOne: null }],
    [
      'a nested value of an AAD attribute',
      storedAttributes,
      { ...storedAttributes, aadTwo: { kind: 'stored-kind', nested: { key: 'x' } } },
    ],
    [
      'a new nested key of an AAD attribute',
      storedAttributes,
      {
        ...storedAttributes,
        aadTwo: { kind: 'stored-kind', nested: { key: 'stored-key', other: 'x' } },
      },
    ],
    [
      'an AAD attribute that is present in one and absent in the other',
      storedAttributes,
      storedAttributesWithoutAadOne,
    ],
  ])('returns false if the versions differ in %s', (_, attributes, otherAttributes) => {
    expect(service.hasSameAAD('known-type-1', attributes, otherAttributes)).toBe(false);
  });

  it('does not read into the AAD attributes if both versions hold the same values', () => {
    let reads = 0;
    const aadTwo = Object.defineProperty({}, 'kind', {
      enumerable: true,
      get: () => {
        reads += 1;
        return 'stored-kind';
      },
    });

    expect(
      service.hasSameAAD(
        'known-type-1',
        { ...storedAttributes, aadTwo },
        { ...storedAttributes, aadTwo, other: 'x' }
      )
    ).toBe(true);
    expect(reads).toBe(0);
  });

  it('compares the AAD if a value differs', () => {
    let reads = 0;
    const aadTwo = Object.defineProperty({}, 'kind', {
      enumerable: true,
      get: () => {
        reads += 1;
        return 'stored-kind';
      },
    });

    expect(
      service.hasSameAAD(
        'known-type-1',
        { ...storedAttributes, aadTwo },
        { ...storedAttributes, aadTwo: { kind: 'stored-kind' } }
      )
    ).toBe(true);
    expect(reads).toBeGreaterThan(0);
  });
});

describe('#getUpdateEncryptionRequirements', () => {
  const NO_ENCRYPTION = { decryptCurrent: false, encryptRequirement: 'none' };
  const ENCRYPT_ONLY = { decryptCurrent: false, encryptRequirement: 'post-merge' };
  const DECRYPT_AND_ENCRYPT = { decryptCurrent: true, encryptRequirement: 'post-merge' };

  beforeEach(() => {
    service.registerType({
      type: 'known-type-1',
      attributesToEncrypt: new Set(['secretOne', 'secretTwo']),
      attributesToIncludeInAAD: new Set(['aadOne', 'aadTwo']),
    });
  });

  const storedAttributes = {
    other: 'stored-other',
    aadOne: 'stored-one',
    aadTwo: { kind: 'stored-kind', nested: { key: 'stored-key' } },
    secretOne: 'stored-ciphertext-one',
    secretTwo: 'stored-ciphertext-two',
  };

  /** The parameters of an update that merges `updatedAttributes` into the stored attributes. */
  const getParams = (
    updatedAttributes: Record<string, unknown>,
    stored: Record<string, unknown> = storedAttributes
  ) => ({
    updatedAttributes,
    storedAttributes: stored,
    // like the merge of the repository: `undefined` is skipped, and plain objects are merged
    mergedAttributes: merge({}, stored, updatedAttributes),
  });

  it('requires nothing for types that are not registered', () => {
    expect(
      service.getUpdateEncryptionRequirements(
        'unknown-type',
        getParams({ secretOne: 'one', aadOne: 'one' })
      )
    ).toEqual(NO_ENCRYPTION);
  });

  it.each([
    ['no attributes', {}, NO_ENCRYPTION],
    ['only attributes that are neither encrypted nor in AAD', { other: 'x' }, NO_ENCRYPTION],
    [
      'encrypted and AAD attributes that are `undefined`',
      { other: 'x', secretOne: undefined, aadOne: undefined },
      NO_ENCRYPTION,
    ],
    ['an AAD attribute with a new value', { aadOne: 'x' }, DECRYPT_AND_ENCRYPT],
    [
      'all AAD attributes with new values',
      { aadOne: 'x', aadTwo: { kind: 'y' } },
      DECRYPT_AND_ENCRYPT,
    ],
    ['an AAD attribute that is `null`', { aadOne: null }, DECRYPT_AND_ENCRYPT],
    [
      'a new value for a part of an AAD attribute',
      { aadTwo: { nested: { key: 'x' } } },
      DECRYPT_AND_ENCRYPT,
    ],
    ['a new part of an AAD attribute', { aadTwo: { nested: { other: 'x' } } }, DECRYPT_AND_ENCRYPT],
    [
      'an AAD attribute with its stored value and another one with a new value',
      { aadOne: 'stored-one', aadTwo: { kind: 'y' } },
      DECRYPT_AND_ENCRYPT,
    ],
    // The stored encrypted attributes stay valid if the AAD stays the same.
    ['an AAD attribute with its stored value', { aadOne: 'stored-one' }, NO_ENCRYPTION],
    [
      'all AAD attributes with their stored values',
      { aadOne: 'stored-one', aadTwo: { nested: { key: 'stored-key' }, kind: 'stored-kind' } },
      NO_ENCRYPTION,
    ],
    [
      'the stored value of a part of an AAD attribute',
      { aadTwo: { nested: { key: 'stored-key' } } },
      NO_ENCRYPTION,
    ],
    ['an encrypted attribute that is `null`', { secretOne: null }, NO_ENCRYPTION],
    [
      'all encrypted attributes, all being `null`',
      { secretOne: null, secretTwo: null },
      NO_ENCRYPTION,
    ],
    [
      'an encrypted attribute that is `null` and an AAD attribute with its stored value',
      { secretOne: null, aadOne: 'stored-one' },
      NO_ENCRYPTION,
    ],
    ['some of the encrypted attributes', { secretOne: 'x' }, ENCRYPT_ONLY],
    [
      'some of the encrypted attributes, the others being `undefined`',
      { secretOne: 'x', secretTwo: undefined },
      ENCRYPT_ONLY,
    ],
    [
      'some of the encrypted attributes and all AAD attributes with their stored values',
      { secretOne: 'x', aadOne: 'stored-one', aadTwo: storedAttributes.aadTwo },
      ENCRYPT_ONLY,
    ],
    [
      'some of the encrypted attributes and an AAD attribute with a new value',
      { secretOne: 'x', aadOne: 'x' },
      DECRYPT_AND_ENCRYPT,
    ],
    [
      'an encrypted attribute that is `null` and an AAD attribute with a new value',
      { secretOne: null, aadOne: 'x' },
      DECRYPT_AND_ENCRYPT,
    ],
    ['all encrypted attributes', { secretOne: 'x', secretTwo: 'y' }, ENCRYPT_ONLY],
    [
      'all encrypted attributes, some being `null`',
      { secretOne: 'x', secretTwo: null },
      ENCRYPT_ONLY,
    ],
    [
      'all encrypted attributes and an AAD attribute with a new value',
      { secretOne: 'x', secretTwo: 'y', aadOne: 'x' },
      ENCRYPT_ONLY,
    ],
    [
      'all encrypted attributes and all AAD attributes with new values',
      { secretOne: 'x', secretTwo: 'y', aadOne: 'x', aadTwo: { kind: 'y' } },
      ENCRYPT_ONLY,
    ],
  ])('when the update supplies %s', (_, updatedAttributes, expected) => {
    expect(
      service.getUpdateEncryptionRequirements('known-type-1', getParams(updatedAttributes))
    ).toEqual(expected);
  });

  it('requires decryption and encryption when the update adds an AAD attribute that is not stored', () => {
    const { aadOne, ...storedAttributesWithoutAAD } = storedAttributes;

    expect(
      service.getUpdateEncryptionRequirements(
        'known-type-1',
        getParams({ aadOne: 'x' }, storedAttributesWithoutAAD)
      )
    ).toEqual(DECRYPT_AND_ENCRYPT);
  });

  it('does not compare the AAD when the update supplies no AAD attribute', () => {
    // attributes that would throw if they were read
    const unreadableAttributes = new Proxy(
      {},
      {
        get: () => {
          throw new Error('The attributes must not be read');
        },
        getOwnPropertyDescriptor: () => {
          throw new Error('The attributes must not be read');
        },
      }
    );

    expect(
      service.getUpdateEncryptionRequirements('known-type-1', {
        updatedAttributes: { other: 'x', secretOne: 'x' },
        storedAttributes: unreadableAttributes,
        mergedAttributes: unreadableAttributes,
      })
    ).toEqual(ENCRYPT_ONLY);
  });

  describe('without a primary encryption key', () => {
    let serviceWithoutPrimaryKey: EncryptedSavedObjectsService;
    beforeEach(() => {
      serviceWithoutPrimaryKey = new EncryptedSavedObjectsService({
        decryptionOnlyCryptos: [createNodeCryptMock('old-key')],
        logger: loggingSystemMock.create().get(),
      });
      serviceWithoutPrimaryKey.registerType({
        type: 'known-type-1',
        attributesToEncrypt: new Set(['secretOne', 'secretTwo']),
        attributesToIncludeInAAD: new Set(['aadOne', 'aadTwo']),
      });
    });

    // The requirements are the same as with a primary encryption key.
    it.each([
      // Nothing has to be encrypted, so these must not fail.
      ['only attributes that are neither encrypted nor in AAD', { other: 'x' }, NO_ENCRYPTION],
      ['an AAD attribute with its stored value', { aadOne: 'stored-one' }, NO_ENCRYPTION],
      ['an encrypted attribute that is `null`', { secretOne: null }, NO_ENCRYPTION],
      [
        'all encrypted attributes, all being `null`',
        { secretOne: null, secretTwo: null },
        NO_ENCRYPTION,
      ],
      // The stored encrypted attributes are bound to the AAD, so they must be encrypted again when
      // it changes. That is not possible without the primary key, so these fail when the attributes
      // are encrypted. They must not be written without encryption.
      ['an AAD attribute with a new value', { aadOne: 'x' }, DECRYPT_AND_ENCRYPT],
      [
        'all AAD attributes with new values',
        { aadOne: 'x', aadTwo: { kind: 'y' } },
        DECRYPT_AND_ENCRYPT,
      ],
      [
        'an AAD attribute with a new value and encrypted attributes that are `undefined`',
        { aadOne: 'x', secretOne: undefined },
        DECRYPT_AND_ENCRYPT,
      ],
      [
        'an encrypted attribute that is `null` and an AAD attribute with a new value',
        { secretOne: null, aadOne: 'x' },
        DECRYPT_AND_ENCRYPT,
      ],
      // A value cannot be encrypted without the primary key, so these fail as well.
      ['some of the encrypted attributes', { secretOne: 'x' }, ENCRYPT_ONLY],
      [
        'some of the encrypted attributes and an AAD attribute with a new value',
        { secretOne: 'x', aadOne: 'x' },
        DECRYPT_AND_ENCRYPT,
      ],
      ['all encrypted attributes', { secretOne: 'x', secretTwo: 'y' }, ENCRYPT_ONLY],
      [
        'all encrypted attributes, some being `null`',
        { secretOne: 'x', secretTwo: null },
        ENCRYPT_ONLY,
      ],
    ])('when the update supplies %s', (_, updatedAttributes, expected) => {
      expect(
        serviceWithoutPrimaryKey.getUpdateEncryptionRequirements(
          'known-type-1',
          getParams(updatedAttributes)
        )
      ).toEqual(expected);
    });

    describe('when the attributes of the update are encrypted', () => {
      const descriptor = { type: 'known-type-1', id: 'object-id' };
      const decryptedAttributes = { aadOne: 'stored-one', secretOne: 'one', secretTwo: 'two' };
      let encryptedAttributes: Record<string, unknown>;

      beforeEach(async () => {
        // the object was encrypted when the decryption-only key was the primary encryption key
        const serviceWithOldPrimaryKey = new EncryptedSavedObjectsService({
          primaryCrypto: createNodeCryptMock('old-key'),
          logger: loggingSystemMock.create().get(),
        });
        serviceWithOldPrimaryKey.registerType({
          type: 'known-type-1',
          attributesToEncrypt: new Set(['secretOne', 'secretTwo']),
          attributesToIncludeInAAD: new Set(['aadOne', 'aadTwo']),
        });
        encryptedAttributes = await serviceWithOldPrimaryKey.encryptAttributes(
          descriptor,
          decryptedAttributes
        );
      });

      it('fails if the AAD has changed, although the stored attributes can be decrypted', async () => {
        await expect(
          serviceWithoutPrimaryKey.decryptAttributes(descriptor, encryptedAttributes)
        ).resolves.toEqual(decryptedAttributes);

        const error = await serviceWithoutPrimaryKey
          .encryptAttributes(descriptor, { ...decryptedAttributes, aadOne: 'x' })
          .catch((err) => err);

        expect(error).toBeInstanceOf(EncryptionError);
        expect(error.message).toBe(
          'Unable to encrypt attribute "secretOne" of saved object "known-type-1,object-id"'
        );
        expect(error.cause.message).toBe(
          'Encryption is disabled because of missing encryption key.'
        );
      });

      it('fails if a value is supplied for an encrypted attribute', async () => {
        await expect(
          serviceWithoutPrimaryKey.encryptAttributes(descriptor, {
            aadOne: 'stored-one',
            secretOne: 'x',
          })
        ).rejects.toThrow(EncryptionError);
      });

      it('does not fail if no encrypted attribute has a value', async () => {
        const attributes = { aadOne: 'x', secretOne: null };

        await expect(
          serviceWithoutPrimaryKey.encryptAttributes(descriptor, attributes)
        ).resolves.toEqual(attributes);
      });
    });
  });
});
