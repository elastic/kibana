/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Crypto, EncryptOutput } from '@elastic/node-crypto';
import typeDetect from 'type-detect';

import type { Logger } from '@kbn/core/server';
import type {
  SavedObjectsUpdateEncryptionParams,
  SavedObjectsUpdateEncryptionRequirements,
} from '@kbn/core-saved-objects-server';
import type { AuthenticatedUser } from '@kbn/core-security-common';
import { stableStringify } from '@kbn/std';

import { EncryptedSavedObjectAttributesDefinition } from './encrypted_saved_object_type_definition';
import { EncryptionError, EncryptionErrorOperation } from './encryption_error';

/**
 * Describes the attributes to encrypt. By default, attribute values won't be exposed to end-users
 * and can only be consumed by the internal Kibana server. If end-users should have access to the
 * encrypted values use `dangerouslyExposeValue: true`
 */
export interface AttributeToEncrypt {
  /**
   * The name of a top-level attribute to encrypt. This is matched against the keys of the saved
   * object's `attributes` with an exact string comparison; dotted paths are NOT resolved, so a
   * name such as `auth.apiKey` would never reach a nested `apiKey` subfield. Registering a dotted
   * key therefore throws, apart from a small grandfathered allowlist.
   */
  readonly key: string;
  readonly dangerouslyExposeValue?: boolean;
}

/**
 * Describes the registration entry for the saved object type that contain attributes that need to
 * be encrypted.
 *
 * Both `attributesToEncrypt` and `attributesToIncludeInAAD` accept top-level attribute names only.
 * Registering a dotted key throws, apart from a small grandfathered allowlist. Registration does
 * not otherwise validate that a name resolves to an existing attribute.
 */
export interface EncryptedSavedObjectTypeRegistration {
  readonly type: string;
  /**
   * The top-level attributes to encrypt. Names are matched against the keys of the saved object's
   * `attributes` with an exact string comparison; dotted paths are NOT resolved, and registering a
   * dotted key throws. A flat name that matches no attribute is silently skipped, which leaves the
   * value in plaintext AND leaves it unstripped from the responses of the standard saved objects
   * client APIs (`get`, `find`, ...).
   */
  readonly attributesToEncrypt: ReadonlySet<string | AttributeToEncrypt>;
  /**
   * The top-level attributes to include in AAD. Names are matched against the keys of the saved
   * object's `attributes` with an exact string comparison; dotted paths are NOT resolved, and
   * registering a dotted key throws. A flat name that matches no attribute is silently omitted
   * from AAD, weakening the integrity binding of the encrypted attributes without failing
   * encryption. Subfields need no separate entry: the entire value of an included attribute
   * contributes to AAD.
   */
  readonly attributesToIncludeInAAD?: ReadonlySet<string>;
  readonly enforceRandomId?: boolean;
}

/**
 * Uniquely identifies saved object.
 */
export interface SavedObjectDescriptor {
  readonly id: string;
  readonly type: string;
  readonly namespace?: string;
}

/**
 * Describes parameters that are common for all EncryptedSavedObjectsService public methods.
 */
interface CommonParameters {
  /**
   * User on behalf of the method is called if determined.
   */
  user?: AuthenticatedUser;
}

/**
 * Describes parameters for the decrypt methods.
 */
interface DecryptParameters extends CommonParameters {
  /**
   * Indicates whether decryption should only be performed using secondary decryption-only keys.
   */
  omitPrimaryEncryptionKey?: boolean;
  /**
   * Indicates whether the object to be decrypted is being converted from a single-namespace type to a multi-namespace type. In this case,
   * we may need to attempt decryption twice: once with a namespace in the descriptor (for use during index migration), and again without a
   * namespace in the descriptor (for use during object migration). In other words, if the object is being decrypted during index migration,
   * the object was previously encrypted with its namespace in the descriptor portion of the AAD; on the other hand, if the object is being
   * decrypted during object migration, the object was never encrypted with its namespace in the descriptor portion of the AAD.
   */
  isTypeBeingConverted?: boolean;
  /**
   * If the originId (old object ID) is present and the object is being converted from a single-namespace type to a multi-namespace type,
   * we will attempt to decrypt with both the old object ID and the current object ID.
   */
  originId?: string;
}

interface EncryptedSavedObjectsServiceOptions {
  /**
   * Service logger instance.
   */
  logger: Logger;

  /**
   * NodeCrypto instance used for both encryption and decryption.
   */
  primaryCrypto?: Crypto;

  /**
   * NodeCrypto instances used ONLY for decryption (i.e. rotated encryption keys).
   */
  decryptionOnlyCryptos?: Readonly<Crypto[]>;
}

/**
 * Utility function that gives array representation of the saved object descriptor respecting
 * optional `namespace` property.
 * @param descriptor Saved Object descriptor to turn into array.
 */
export function descriptorToArray(descriptor: SavedObjectDescriptor) {
  return descriptor.namespace
    ? [descriptor.namespace, descriptor.type, descriptor.id]
    : [descriptor.type, descriptor.id];
}

/**
 * Represents the service that tracks all saved object types that might contain attributes that need
 * to be encrypted before they are stored and eventually decrypted when retrieved. The service
 * performs encryption only based on registered saved object types that are known to contain such
 * attributes.
 */
export class EncryptedSavedObjectsService {
  /**
   * Map of all registered saved object types where the `key` is saved object type and the `value`
   * is the definition (names of attributes that need to be encrypted etc.).
   */
  private readonly typeDefinitions: Map<string, EncryptedSavedObjectAttributesDefinition> =
    new Map();

  constructor(private readonly options: EncryptedSavedObjectsServiceOptions) {}

  /**
   * Registers saved object type as the one that contains attributes that should be encrypted.
   * @param typeRegistration Saved object type registration parameters.
   * @throws Will throw if `attributesToEncrypt` is empty.
   * @throws Will throw if the type is already registered.
   * @throws Will throw if the type is not known saved object type.
   */
  public registerType(typeRegistration: EncryptedSavedObjectTypeRegistration) {
    if (typeRegistration.attributesToEncrypt.size === 0) {
      throw new Error(`The "attributesToEncrypt" array for "${typeRegistration.type}" is empty.`);
    }

    if (this.typeDefinitions.has(typeRegistration.type)) {
      throw new Error(`The "${typeRegistration.type}" saved object type is already registered.`);
    }

    this.typeDefinitions.set(
      typeRegistration.type,
      new EncryptedSavedObjectAttributesDefinition(typeRegistration)
    );
  }

  /**
   * Checks whether specified saved object type is registered as the one that contains attributes
   * that should be encrypted.
   * @param type Saved object type.
   */
  public isRegistered(type: string) {
    return this.typeDefinitions.has(type);
  }

  /**
   * Gets an array containing all registered type name
   *
   * @returns Array<string> - all SO type names registered with the ESO service
   */
  public getRegisteredTypes(): string[] {
    return Array.from(this.typeDefinitions.keys());
  }

  /**
   * Gets a hash map for all types registered with the ESO service
   *
   * @returns Record<string, string> - type names and unique hash
   */
  public getRegisteredTypeHashMap(): Record<string, string> {
    const registeredTypes = {} as Record<string, string>;
    for (const [key, value] of this.typeDefinitions) {
      registeredTypes[key] = value.getDefinitionHash(key);
    }
    return registeredTypes;
  }

  /**
   * Checks whether the ESO type has explicitly opted out of enforcing random IDs.
   * @param type Saved object type.
   * @returns boolean - true unless explicitly opted out by setting enforceRandomId to false
   */
  public shouldEnforceRandomId(type: string) {
    const typeDefinition = this.typeDefinitions.get(type);
    return typeDefinition?.enforceRandomId !== false;
  }

  /**
   * Returns the set of attribute names that are encrypted for the given type.
   * Returns undefined if the type is not registered.
   * @param type Saved object type.
   */
  public getEncryptedAttributes(type: string): ReadonlySet<string> | undefined {
    const attributes = this.typeDefinitions.get(type)?.attributesToEncrypt;
    return attributes ? new Set(attributes) : undefined;
  }

  /**
   * Determines what a partial update has to do to keep the object decryptable once the supplied
   * attributes are merged into the stored ones. An attribute counts as supplied when it is an own
   * property of `updatedAttributes` with a value other than `undefined`.
   *
   * The requirements do not depend on the encryption keys that are available. Without the primary
   * encryption key, an update that requires encryption fails when its attributes are encrypted. It
   * must not be written without encryption: a changed AAD would leave the stored encrypted
   * attributes undecryptable.
   * @param type Saved object type.
   * @param params The (NOT encrypted) attributes supplied to the update, the attributes of the
   * object as they are stored, and the attributes of the object after the merge.
   */
  public getUpdateEncryptionRequirements(
    type: string,
    { updatedAttributes, storedAttributes, mergedAttributes }: SavedObjectsUpdateEncryptionParams
  ): SavedObjectsUpdateEncryptionRequirements {
    const typeDefinition = this.typeDefinitions.get(type);
    if (!typeDefinition || updatedAttributes == null) {
      return { decryptCurrent: false, encryptRequirement: 'none' };
    }

    const suppliedAttributes = Object.keys(updatedAttributes).filter(
      (attributeName) => updatedAttributes[attributeName] !== undefined
    );
    const suppliedSecrets = suppliedAttributes.filter((attributeName) =>
      typeDefinition.shouldBeEncrypted(attributeName)
    );
    // An encrypted attribute that is supplied as `null` is removed, so it has no value to encrypt.
    const suppliesSecretValue = suppliedSecrets.some(
      (attributeName) => updatedAttributes[attributeName] !== null
    );
    // Only an update that supplies an AAD attribute can change the AAD. It does not change it if the
    // merge leaves every AAD attribute as it is stored, for example because the update supplies the
    // stored values again.
    const changesAAD =
      suppliedAttributes.some((attributeName) =>
        typeDefinition.shouldBeIncludedInAAD(attributeName)
      ) && !this.hasSameAAD(type, storedAttributes, mergedAttributes);

    // No encrypted attribute gets a new value, and the stored ones are still bound to the same AAD.
    if (!suppliesSecretValue && !changesAAD) {
      return { decryptCurrent: false, encryptRequirement: 'none' };
    }

    // The stored encrypted attributes are still bound to the same AAD. Only the supplied ones have
    // to be encrypted, and the other ones are kept as they are stored.
    if (!changesAAD) {
      return { decryptCurrent: false, encryptRequirement: 'post-merge' };
    }

    // The AAD changes, so every encrypted attribute must be encrypted again. The stored attributes
    // only have to be decrypted if some of the encrypted attributes are not replaced by the update.
    return {
      decryptCurrent: suppliedSecrets.length < typeDefinition.attributesToEncrypt.size,
      encryptRequirement: 'post-merge',
    };
  }

  /**
   * Takes saved object attributes for the specified type and, depending on the type definition,
   * either decrypts or strips encrypted attributes (e.g. in case AAD or encryption key has changed
   * and decryption is no longer possible).
   * @param descriptor Saved object descriptor (ID, type and optional namespace)
   * @param attributes Object that includes a dictionary of __ALL__ saved object attributes stored
   * in Elasticsearch.
   * @param [originalAttributes] An optional dictionary of __ALL__ saved object original attributes
   * that were used to create that saved object (i.e. values are NOT encrypted).
   * @param [params] Parameters that control the way encrypted attributes are handled.
   */
  public async stripOrDecryptAttributes<T extends Record<string, unknown>>(
    descriptor: SavedObjectDescriptor,
    attributesToStripOrDecrypt: T,
    originalAttributes?: T,
    params?: DecryptParameters
  ) {
    const { attributes, attributesToDecrypt } = this.prepareAttributesForStripOrDecrypt(
      descriptor,
      attributesToStripOrDecrypt,
      originalAttributes
    );
    try {
      const decryptedAttributes = attributesToDecrypt
        ? await this.decryptAttributes(descriptor, attributesToDecrypt, params)
        : {};
      return { attributes: { ...attributes, ...decryptedAttributes } };
    } catch (error) {
      return { attributes, error };
    }
  }

  /**
   * Takes saved object attributes for the specified type and, depending on the type definition,
   * either decrypts or strips encrypted attributes (e.g. in case AAD or encryption key has changed
   * and decryption is no longer possible).
   * @param descriptor Saved object descriptor (ID, type and optional namespace)
   * @param attributesToStripOrDecrypt Object that includes a dictionary of __ALL__ saved object attributes stored
   * in Elasticsearch.
   * @param [originalAttributes] An optional dictionary of __ALL__ saved object original attributes
   * that were used to create that saved object (i.e. values are NOT encrypted).
   * @param [params] Parameters that control the way encrypted attributes are handled.
   */
  public stripOrDecryptAttributesSync<T extends Record<string, unknown>>(
    descriptor: SavedObjectDescriptor,
    attributesToStripOrDecrypt: T,
    originalAttributes?: T,
    params?: DecryptParameters
  ) {
    const { attributes, attributesToDecrypt } = this.prepareAttributesForStripOrDecrypt(
      descriptor,
      attributesToStripOrDecrypt,
      originalAttributes
    );
    try {
      const decryptedAttributes = attributesToDecrypt
        ? this.decryptAttributesSync(descriptor, attributesToDecrypt, params)
        : {};
      return { attributes: { ...attributes, ...decryptedAttributes } };
    } catch (error) {
      return { attributes, error };
    }
  }

  /**
   * Takes saved object attributes for the specified type and, depending on the type definition,
   * either strips encrypted attributes, replaces with original decrypted value if available, or
   * prepares them for decryption.
   * @internal
   */
  private prepareAttributesForStripOrDecrypt<T extends Record<string, unknown>>(
    descriptor: SavedObjectDescriptor,
    attributes: T,
    originalAttributes?: T
  ) {
    const typeDefinition = this.typeDefinitions.get(descriptor.type);
    if (typeDefinition === undefined) {
      return { attributes, attributesToDecrypt: null };
    }

    let attributesToDecrypt: T | undefined;
    const clonedAttributes: Record<string, unknown> = {};
    for (const [attributeName, attributeValue] of Object.entries(attributes)) {
      // We should strip encrypted attribute if definition explicitly mandates that.
      if (typeDefinition.shouldBeStripped(attributeName)) {
        continue;
      }

      // If attribute isn't supposed to be encrypted, just copy it to the resulting attribute set.
      if (!typeDefinition.shouldBeEncrypted(attributeName)) {
        clonedAttributes[attributeName] = attributeValue;
      } else if (originalAttributes) {
        // If attribute should be decrypted, but we have original attributes used to create object
        // we should get raw unencrypted value from there to avoid performance penalty.
        clonedAttributes[attributeName] = originalAttributes[attributeName];
      } else if (!attributesToDecrypt) {
        // Decrypt only attributes that are supposed to be exposed.
        attributesToDecrypt = Object.fromEntries(
          Object.entries(attributes).filter(([key]) => !typeDefinition.shouldBeStripped(key))
        ) as T;
      }
    }

    return {
      attributes: clonedAttributes as T,
      attributesToDecrypt:
        attributesToDecrypt && Object.keys(attributesToDecrypt).length > 0
          ? attributesToDecrypt
          : null,
    };
  }

  private *attributesToEncryptIterator<T extends Record<string, unknown>>(
    descriptor: SavedObjectDescriptor,
    attributes: T,
    params?: CommonParameters
  ): Iterator<[unknown, string], T, string> {
    const typeDefinition = this.typeDefinitions.get(descriptor.type);
    if (typeDefinition === undefined) {
      return attributes;
    }
    let encryptionAAD: string | undefined;

    const encryptedAttributes: Record<string, string> = {};
    for (const attributeName of typeDefinition.attributesToEncrypt) {
      const attributeValue = attributes[attributeName];
      if (attributeValue != null) {
        if (!encryptionAAD) {
          encryptionAAD = this.getAAD(typeDefinition, descriptor, attributes);
        }
        try {
          encryptedAttributes[attributeName] = (yield [attributeValue, encryptionAAD])!;
        } catch (err) {
          this.options.logger.error(
            `Failed to encrypt "${attributeName}" attribute of saved object "${descriptorToArray(
              descriptor
            )}": ${err.message || err}`
          );

          throw new EncryptionError(
            `Unable to encrypt attribute "${attributeName}" of saved object "${descriptorToArray(
              descriptor
            )}"`,
            attributeName,
            EncryptionErrorOperation.Encryption,
            err
          );
        }
      }
    }

    // Normally we expect all registered to-be-encrypted attributes to be defined, but if it's
    // not the case we should collect and log them to make troubleshooting easier.
    const encryptedAttributesKeys = Object.keys(encryptedAttributes);
    if (encryptedAttributesKeys.length !== typeDefinition.attributesToEncrypt.size) {
      this.options.logger.debug(
        () =>
          `The following attributes of saved object "${descriptorToArray(
            descriptor
          )}" should have been encrypted: ${Array.from(
            typeDefinition.attributesToEncrypt
          )}, but found only: ${encryptedAttributesKeys}`
      );
    }

    if (encryptedAttributesKeys.length === 0) {
      return attributes;
    }

    return {
      ...attributes,
      ...encryptedAttributes,
    };
  }

  /**
   * Takes saved object attributes for the specified type and encrypts all of them that are supposed
   * to be encrypted if any and returns that __NEW__ attributes dictionary back. If none of the
   * attributes were encrypted original attributes dictionary is returned.
   * @param descriptor Descriptor of the saved object to encrypt attributes for.
   * @param attributes Dictionary of __ALL__ saved object attributes.
   * @param [params] Additional parameters.
   * @throws Will throw if encryption fails for whatever reason.
   */
  public async encryptAttributes<T extends Record<string, unknown>>(
    descriptor: SavedObjectDescriptor,
    attributes: T,
    params?: CommonParameters
  ): Promise<T> {
    const iterator = this.attributesToEncryptIterator<T>(descriptor, attributes, params);

    let iteratorResult = iterator.next();
    while (!iteratorResult.done) {
      const [attributeValue, encryptionAAD] = iteratorResult.value;
      // We check this inside of the iterator to throw only if we do need to encrypt anything.
      if (this.options.primaryCrypto) {
        try {
          iteratorResult = iterator.next(
            await this.options.primaryCrypto.encrypt(attributeValue, encryptionAAD)
          );
        } catch (err) {
          iterator.throw!(err);
        }
      } else {
        iterator.throw!(new Error('Encryption is disabled because of missing encryption key.'));
      }
    }

    return iteratorResult.value;
  }

  /**
   * Takes saved object attributes for the specified type and encrypts all of them that are supposed
   * to be encrypted if any and returns that __NEW__ attributes dictionary back. If none of the
   * attributes were encrypted original attributes dictionary is returned.
   * @param descriptor Descriptor of the saved object to encrypt attributes for.
   * @param attributes Dictionary of __ALL__ saved object attributes.
   * @param [params] Additional parameters.
   * @throws Will throw if encryption fails for whatever reason.
   */
  public encryptAttributesSync<T extends Record<string, unknown>>(
    descriptor: SavedObjectDescriptor,
    attributes: T,
    params?: CommonParameters
  ): T {
    const iterator = this.attributesToEncryptIterator<T>(descriptor, attributes, params);

    let iteratorResult = iterator.next();
    while (!iteratorResult.done) {
      const [attributeValue, encryptionAAD] = iteratorResult.value;
      // We check this inside of the iterator to throw only if we do need to encrypt anything.
      if (this.options.primaryCrypto) {
        try {
          iteratorResult = iterator.next(
            this.options.primaryCrypto.encryptSync(attributeValue, encryptionAAD)
          );
        } catch (err) {
          iterator.throw!(err);
        }
      } else {
        iterator.throw!(new Error('Encryption is disabled because of missing encryption key.'));
      }
    }

    return iteratorResult.value;
  }

  /**
   * Takes saved object attributes for the specified type and decrypts all of them that are supposed
   * to be encrypted if any and returns that __NEW__ attributes dictionary back. If none of the
   * attributes were decrypted original attributes dictionary is returned.
   * @param descriptor Descriptor of the saved object to decrypt attributes for.
   * @param attributes Dictionary of __ALL__ saved object attributes.
   * @param [params] Additional parameters.
   * @throws Will throw if decryption fails for whatever reason.
   * @throws Will throw if any of the attributes to decrypt is not a string.
   */
  public async decryptAttributes<T extends Record<string, unknown>>(
    descriptor: SavedObjectDescriptor,
    attributes: T,
    params?: DecryptParameters
  ): Promise<T> {
    const decrypters = this.getDecrypters(params?.omitPrimaryEncryptionKey);
    const iterator = this.attributesToDecryptIterator<T>(descriptor, attributes, params);

    let iteratorResult = iterator.next();
    while (!iteratorResult.done) {
      const [attributeValue, encryptionAADs] = iteratorResult.value;

      // We check this inside of the iterator to throw only if we do need to decrypt anything.
      let decryptionError =
        decrypters.length === 0
          ? new Error('Decryption is disabled because of missing decryption keys.')
          : undefined;
      const decryptersPerAAD = decrypters.flatMap((decr) =>
        encryptionAADs.map((aad) => [decr, aad] as [Crypto, string])
      );
      for (const [decrypter, encryptionAAD] of decryptersPerAAD) {
        try {
          iteratorResult = iterator.next(await decrypter.decrypt(attributeValue, encryptionAAD));
          decryptionError = undefined;
          break;
        } catch (err) {
          // Remember the error thrown when we tried to decrypt with the primary key.
          if (!decryptionError) {
            decryptionError = err;
          }
        }
      }

      if (decryptionError) {
        iterator.throw!(decryptionError);
      }
    }

    return iteratorResult.value;
  }

  /**
   * Takes saved object attributes for the specified type and decrypts all of them that are supposed
   * to be encrypted if any and returns that __NEW__ attributes dictionary back. If none of the
   * attributes were decrypted original attributes dictionary is returned.
   * @param descriptor Descriptor of the saved object to decrypt attributes for.
   * @param attributes Dictionary of __ALL__ saved object attributes.
   * @param [params] Additional parameters.
   * @throws Will throw if decryption fails for whatever reason.
   * @throws Will throw if any of the attributes to decrypt is not a string.
   */
  public decryptAttributesSync<T extends Record<string, unknown>>(
    descriptor: SavedObjectDescriptor,
    attributes: T,
    params?: DecryptParameters
  ): T {
    const decrypters = this.getDecrypters(params?.omitPrimaryEncryptionKey);
    const iterator = this.attributesToDecryptIterator<T>(descriptor, attributes, params);

    let iteratorResult = iterator.next();
    while (!iteratorResult.done) {
      const [attributeValue, encryptionAADs] = iteratorResult.value;

      // We check this inside of the iterator to throw only if we do need to decrypt anything.
      let decryptionError =
        decrypters.length === 0
          ? new Error('Decryption is disabled because of missing decryption keys.')
          : undefined;
      const decryptersPerAAD = decrypters.flatMap((decr) =>
        encryptionAADs.map((aad) => [decr, aad] as [Crypto, string])
      );
      for (const [decrypter, encryptionAAD] of decryptersPerAAD) {
        try {
          iteratorResult = iterator.next(decrypter.decryptSync(attributeValue, encryptionAAD));
          decryptionError = undefined;
          break;
        } catch (err) {
          // Remember the error thrown when we tried to decrypt with the primary key.
          if (!decryptionError) {
            decryptionError = err;
          }
        }
      }

      if (decryptionError) {
        iterator.throw!(decryptionError);
      }
    }

    return iteratorResult.value;
  }

  private *attributesToDecryptIterator<T extends Record<string, unknown>>(
    descriptor: SavedObjectDescriptor,
    attributes: T,
    params?: DecryptParameters
  ): Iterator<[string, string[]], T, EncryptOutput> {
    const typeDefinition = this.typeDefinitions.get(descriptor.type);
    if (typeDefinition === undefined) {
      return attributes;
    }
    const encryptionAADs: string[] = [];
    const decryptedAttributes: Record<string, EncryptOutput> = {};
    for (const attributeName of typeDefinition.attributesToEncrypt) {
      const attributeValue = attributes[attributeName];
      if (attributeValue == null) {
        continue;
      }

      if (typeof attributeValue !== 'string') {
        const errorMessage = `Encrypted "${attributeName}" attribute should be a string, but found ${typeDetect(
          attributeValue
        )}`;
        // Log this failure like a failed decryption, so that a caller that handles the error does
        // not have to log it.
        this.options.logger.error(
          `Failed to decrypt attribute "${attributeName}" of saved object "${descriptorToArray(
            descriptor
          )}": ${errorMessage}`
        );

        throw new Error(errorMessage);
      }
      if (!encryptionAADs.length) {
        if (params?.isTypeBeingConverted) {
          // The object is either pending conversion to a multi-namespace type, or it was just converted. We may need to attempt to decrypt
          // it with several different descriptors depending upon how the migrations are structured, and whether this is a full index
          // migration or a single document migration. Note that the originId is set either when the document is converted _or_ when it is
          // imported with "createNewCopies: false", so we have to try with and without it.
          const decryptDescriptors = params.originId
            ? [{ ...descriptor, id: params.originId }, descriptor]
            : [descriptor];
          for (const decryptDescriptor of decryptDescriptors) {
            encryptionAADs.push(this.getAAD(typeDefinition, decryptDescriptor, attributes));
            if (descriptor.namespace) {
              const { namespace, ...alternateDescriptor } = decryptDescriptor;
              encryptionAADs.push(this.getAAD(typeDefinition, alternateDescriptor, attributes));
            }
          }
        } else {
          encryptionAADs.push(this.getAAD(typeDefinition, descriptor, attributes));
        }
      }
      try {
        decryptedAttributes[attributeName] = (yield [attributeValue, encryptionAADs])!;
      } catch (err) {
        this.options.logger.error(
          `Failed to decrypt attribute "${attributeName}" of saved object "${descriptorToArray(
            descriptor
          )}": ${err.message || err}`
        );

        throw new EncryptionError(
          `Unable to decrypt attribute "${attributeName}" of saved object "${descriptorToArray(
            descriptor
          )}"`,
          attributeName,
          EncryptionErrorOperation.Decryption,
          err
        );
      }
    }

    // Normally we expect all registered to-be-encrypted attributes to be defined, but if it's
    // not the case we should collect and log them to make troubleshooting easier.
    const decryptedAttributesKeys = Object.keys(decryptedAttributes);
    if (decryptedAttributesKeys.length !== typeDefinition.attributesToEncrypt.size) {
      this.options.logger.debug(
        () =>
          `The following attributes of saved object "${descriptorToArray(
            descriptor
          )}" should have been decrypted: ${Array.from(
            typeDefinition.attributesToEncrypt
          )}, but found only: ${decryptedAttributesKeys}`
      );
    }

    if (decryptedAttributesKeys.length === 0) {
      return attributes;
    }

    return {
      ...attributes,
      ...decryptedAttributes,
    };
  }

  /**
   * Generates string representation of the Additional Authenticated Data based on the specified saved
   * object type and attributes.
   * @param typeDefinition Encrypted saved object type definition.
   * @param descriptor Descriptor of the saved object to get AAD for.
   * @param attributes All attributes of the saved object instance of the specified type.
   */
  private getAAD(
    typeDefinition: EncryptedSavedObjectAttributesDefinition,
    descriptor: SavedObjectDescriptor,
    attributes: Record<string, unknown>
  ) {
    // Collect all attributes (both keys and values) that should contribute to AAD.
    const attributesAAD: Record<string, unknown> =
      typeDefinition.collectAttributesForAAD(attributes);

    if (Object.keys(attributesAAD).length === 0) {
      this.options.logger.debug(
        () =>
          `The AAD for saved object "${descriptorToArray(
            descriptor
          )}" does not include any attributes.`
      );
    }

    // Always add the descriptor to the AAD.
    return stableStringify([...descriptorToArray(descriptor), attributesAAD]);
  }

  /**
   * Checks whether two versions of the attributes of the same saved object produce the same AAD.
   * The descriptor is the same for both, so only the attributes that contribute to AAD are
   * compared. A type that is not registered has no AAD, so its versions always match.
   * @param type Saved object type.
   * @param attributes All attributes of one version of the saved object.
   * @param otherAttributes All attributes of the other version of the saved object.
   */
  public hasSameAAD(
    type: string,
    attributes: Record<string, unknown>,
    otherAttributes: Record<string, unknown>
  ): boolean {
    const typeDefinition = this.typeDefinitions.get(type);
    if (typeDefinition === undefined) {
      return true;
    }

    // Two versions that hold the same value for every AAD attribute produce the same AAD. A partial
    // update leaves the attributes that it does not supply untouched, so this is the common case,
    // and it avoids building the AAD of both versions.
    let hasSameValues = true;
    for (const attributeName of typeDefinition.attributesToIncludeInAAD ?? []) {
      if (attributes[attributeName] !== otherAttributes[attributeName]) {
        hasSameValues = false;
        break;
      }
    }
    if (hasSameValues) {
      return true;
    }

    // Otherwise compare them in the form that is used for encryption.
    return (
      stableStringify(typeDefinition.collectAttributesForAAD(attributes)) ===
      stableStringify(typeDefinition.collectAttributesForAAD(otherAttributes))
    );
  }

  /**
   * Returns list of NodeCrypto instances used for decryption.
   * @param omitPrimaryEncryptionKey Specifies whether returned decrypters shouldn't include primary
   * encryption/decryption crypto.
   */
  private getDecrypters(omitPrimaryEncryptionKey?: boolean) {
    if (omitPrimaryEncryptionKey) {
      if (!this.options.decryptionOnlyCryptos || this.options.decryptionOnlyCryptos.length === 0) {
        throw new Error(
          `"omitPrimaryEncryptionKey" cannot be set when secondary keys aren't configured.`
        );
      }

      return this.options.decryptionOnlyCryptos;
    }

    return [
      ...(this.options.primaryCrypto ? [this.options.primaryCrypto] : []),
      ...(this.options.decryptionOnlyCryptos ?? []),
    ];
  }

  public __dangerousClone(
    typeRegistrationOverrides?: EncryptedSavedObjectTypeRegistration[]
  ): EncryptedSavedObjectsService {
    const dangerouslyExposeAttributes = (
      registration: EncryptedSavedObjectTypeRegistration
    ): EncryptedSavedObjectTypeRegistration => {
      const attributesToEncrypt = new Set<string | AttributeToEncrypt>(
        [...registration.attributesToEncrypt].map((attr) => {
          const key = typeof attr === 'string' ? attr : attr.key;
          return { key, dangerouslyExposeValue: true };
        })
      );
      return { ...registration, attributesToEncrypt };
    };

    const clone = new EncryptedSavedObjectsService(this.options);

    for (const registration of typeRegistrationOverrides ?? []) {
      clone.registerType(dangerouslyExposeAttributes(registration));
    }

    for (const [type, { attributesToEncrypt, attributesToIncludeInAAD, enforceRandomId }] of this
      .typeDefinitions) {
      if (!clone.isRegistered(type)) {
        clone.registerType(
          dangerouslyExposeAttributes({
            type,
            attributesToEncrypt,
            attributesToIncludeInAAD,
            enforceRandomId,
          })
        );
      }
    }

    return clone;
  }
}
