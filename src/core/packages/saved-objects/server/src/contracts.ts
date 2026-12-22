/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import type {
  SavedObjectsClientContract,
  ISavedObjectsRepository,
} from '@kbn/core-saved-objects-api-server';
import type { ISavedObjectsSerializer } from './serialization';
import type {
  SavedObjectsClientFactoryProvider,
  SavedObjectsClientProviderOptions,
  SavedObjectsEncryptionExtensionFactory,
  SavedObjectsSecurityExtensionFactory,
  SavedObjectsSpacesExtensionFactory,
  SavedObjectsOlsExtensionFactory,
} from './client_factory';
import type { SavedObjectsType } from './saved_objects_type';
import type { ISavedObjectTypeRegistry } from './type_registry';
import type { ISavedObjectsExporter } from './export';
import type {
  AccessControlImportTransformsFactory,
  ISavedObjectsImporter,
  SavedObjectsImporterOptions,
} from './import';
import type { SavedObjectsExtensions } from './extensions/extensions';

export interface SavedObjectsAccessControlTransforms {
  createImportTransforms: AccessControlImportTransformsFactory;
}

/**
 * Saved Objects is Kibana's data persistence mechanism allowing plugins to
 * use Elasticsearch for storing and querying state. The SavedObjectsServiceSetup API exposes methods
 * or registering Saved Object types, and creating and registering Saved Object client factories.
 *
 * @remarks
 * When plugins access the Saved Objects client, a new client is created using
 * the factory provided to `setClientFactory`.
 *
 * @example
 * ```ts
 * import { SavedObjectsClient, CoreSetup } from 'src/core/server';
 *
 * export class Plugin() {
 *   setup: (core: CoreSetup) => {
 *     core.savedObjects.setClientFactory(({ request: KibanaRequest }) => {
 *       return new SavedObjectsClient(core.savedObjects.scopedRepository(request));
 *     })
 *   }
 * }
 * ```
 *
 * @example
 * ```ts
 * import { SavedObjectsClient, CoreSetup } from 'src/core/server';
 * import { mySoType } from './saved_objects'
 *
 * export class Plugin() {
 *   setup: (core: CoreSetup) => {
 *     core.savedObjects.registerType(mySoType);
 *   }
 * }
 * ```
 *
 * @public
 */
export interface SavedObjectsServiceSetup {
  /**
   * Set the default {@link SavedObjectsClientFactoryProvider | factory provider} for creating Saved Objects clients.
   * Only one provider can be set, subsequent calls to this method will fail.
   */
  setClientFactoryProvider: (clientFactoryProvider: SavedObjectsClientFactoryProvider) => void;

  /**
   * Sets the {@link SavedObjectsEncryptionExtensionFactory encryption extension factory}.
   */
  setEncryptionExtension: (factory: SavedObjectsEncryptionExtensionFactory) => void;

  /**
   * Sets the {@link SavedObjectsSecurityExtensionFactory security extension factory}.
   */
  setSecurityExtension: (factory: SavedObjectsSecurityExtensionFactory) => void;

  /**
   * Sets the {@link SavedObjectsSpacesExtensionFactory spaces extension factory}.
   */
  setSpacesExtension: (factory: SavedObjectsSpacesExtensionFactory) => void;

  /**
   * Sets the {@link SavedObjectsOlsExtensionFactory OLS extension factory}.
   */
  setOlsExtension: (factory: SavedObjectsOlsExtensionFactory) => void;

  /**
   * Sets the {@link SavedObjectsAccessControlTransforms access control transforms}.
   */
  setAccessControlTransforms: (transforms: SavedObjectsAccessControlTransforms) => void;

  /**
   * Register a {@link SavedObjectsType | savedObjects type} definition.
   *
   * See the {@link SavedObjectsTypeMappingDefinition | mappings format} and
   * {@link SavedObjectMigrationMap | migration format} for more details about these.
   *
   * @example
   * ```ts
   * // src/plugins/my_plugin/server/saved_objects/my_type.ts
   * import { SavedObjectsType } from 'src/core/server';
   * import * as migrations from './migrations';
   * import * as schemas from './schemas';
   *
   * export const myType: SavedObjectsType = {
   *   name: 'MyType',
   *   hidden: false,
   *   namespaceType: 'multiple',
   *   mappings: {
   *     properties: {
   *       textField: {
   *         type: 'text',
   *       },
   *       boolField: {
   *         type: 'boolean',
   *       },
   *     },
   *   },
   *   migrations: {
   *     '2.0.0': migrations.migrateToV2,
   *     '2.1.0': migrations.migrateToV2_1
   *   },
   *   schemas: {
   *     '2.0.0': schemas.v2,
   *     '2.1.0': schemas.v2_1,
   *   },
   * };
   *
   * // src/plugins/my_plugin/server/plugin.ts
   * import { SavedObjectsClient, CoreSetup } from 'src/core/server';
   * import { myType } from './saved_objects';
   *
   * export class Plugin() {
   *   setup: (core: CoreSetup) => {
   *     core.savedObjects.registerType(myType);
   *   }
   * }
   * ```
   */
  registerType: <Attributes = unknown>(type: SavedObjectsType<Attributes>) => void;

  /**
   * Returns the default index used for saved objects.
   */
  getDefaultIndex: () => string;
}

/**
 * Saved Objects is Kibana's data persistence mechanism allowing plugins to
 * use Elasticsearch for storing and querying state. The
 * SavedObjectsServiceStart API provides a scoped Saved Objects client for
 * interacting with Saved Objects.
 *
 * @public
 */
export interface SavedObjectsServiceStart {
  /**
   * Creates a {@link SavedObjectsClientContract | Saved Objects client} that
   * uses the credentials from the passed in request to authenticate with
   * Elasticsearch.
   *
   * A client that is already scoped to the incoming request is also exposed
   * from the route handler context see {@link RequestHandlerContext}.
   */
  getScopedClient: (
    req: KibanaRequest,
    options?: SavedObjectsClientProviderOptions
  ) => SavedObjectsClientContract;
  /**
   * Creates a {@link SavedObjectsClientContract | Saved Objects client} that
   * uses the internal Kibana user for authenticating with Elasticsearch.
   * This client supports extensions (encryption, spaces) but bypasses user-based security.
   *
   * @param options - Options for configuring the internal client.
   *
   * @remarks
   * This is intended for internal operations that need extension support
   * (like encryption) but should not be scoped to a specific user.
   *
   * **Security Note**: The security extension is automatically excluded to prevent
   * user-based filtering. Use this only for operations that should run with
   * system-level privileges.
   *
   * Use this instead of creating fake requests to work around security scoping.
   *
   * The client has no object-level security (OLS) extension, so it does not apply the access
   * policy of any type. A caller that serves a user through it checks that user's access itself.
   *
   * @example
   * ```typescript
   * // Basic usage
   * const client = savedObjects.getUnsafeInternalClient();
   *
   * // With hidden types
   * const client = savedObjects.getUnsafeInternalClient({
   *   includedHiddenTypes: ['fleet-agent-policies']
   * });
   * ```
   */
  getUnsafeInternalClient: (
    options?: SavedObjectsClientProviderOptions
  ) => SavedObjectsClientContract;
  /**
   * Creates a {@link ISavedObjectsRepository | Saved Objects repository} that
   * uses the credentials from the passed in request to authenticate with
   * Elasticsearch.
   *
   * @param req - The request to create the scoped repository from.
   * @param includedHiddenTypes - A list of additional hidden types the repository should have access to.
   * @param extensions - Extensions that the repository should use (for encryption, security, spaces, and OLS).
   *
   * @remarks
   * Prefer using `getScopedClient`. This should only be used when using methods
   * not exposed on {@link SavedObjectsClientContract}
   *
   * Without `extensions`, the repository has neither the security nor the object-level security
   * (OLS) extension: it checks no Kibana privileges and applies no type's access policy, and only the
   * request's Elasticsearch credentials limit it. Such a call on a type with an access policy needs
   * a reviewed exception.
   *
   * With `extensions` that leave out `olsExtension`, the repository gets Core's fail-closed OLS
   * extension, which acts for no user: objects that the type's default access does not open stay
   * hidden, writes that need ownership fail, and new objects get no ACL.
   */
  createScopedRepository: (
    req: KibanaRequest,
    includedHiddenTypes?: string[],
    extensions?: SavedObjectsExtensions
  ) => ISavedObjectsRepository;
  /**
   * Creates a {@link ISavedObjectsRepository | Saved Objects repository} that
   * uses the internal Kibana user for authenticating with Elasticsearch.
   *
   * @param includedHiddenTypes - A list of additional hidden types the repository should have access to.
   * @param extensions - Extensions that the repository should use (for encryption, security, and spaces).
   *
   * @remarks
   * Without an object-level security (OLS) extension in `extensions`, the repository does not apply
   * the access policy of any type. A caller that serves a user through it checks that user's access
   * itself.
   */
  createInternalRepository: (
    includedHiddenTypes?: string[],
    extensions?: SavedObjectsExtensions
  ) => ISavedObjectsRepository;
  /**
   * Creates a {@link ISavedObjectsSerializer | serializer} that is aware of all registered types.
   */
  createSerializer: () => ISavedObjectsSerializer;
  /**
   * Creates an {@link ISavedObjectsExporter | exporter} bound to given client.
   */
  createExporter: (client: SavedObjectsClientContract) => ISavedObjectsExporter;
  /**
   * Creates an {@link ISavedObjectsImporter | importer} bound to given client.
   */
  createImporter: (
    client: SavedObjectsClientContract,
    options?: SavedObjectsImporterOptions
  ) => ISavedObjectsImporter;
  /**
   * Returns the {@link ISavedObjectTypeRegistry | registry} containing all registered
   * {@link SavedObjectsType | saved object types}
   */
  getTypeRegistry: () => ISavedObjectTypeRegistry;
  /**
   * Returns the (alias to the) index that the specified saved object type is stored in.
   *
   * @param type The SO type to retrieve the index/alias for.
   */
  getIndexForType: (type: string) => string;
  /**
   * Returns the (alias to the) index that the specified saved object type is stored in.
   *
   * @remark if multiple types are living in the same index, duplicates will be removed.
   * @param types The SO types to retrieve the index/alias for.
   */
  getIndicesForTypes: (types: string[]) => string[];
  /**
   * Returns the default index used for saved objects.
   */
  getDefaultIndex: () => string;
  /**
   * Returns all (aliases to) kibana system indices used for saved object storage.
   *
   * @remarks Only the indices effectively present in the current running environment will be returned.
   */
  getAllIndices: () => string[];
}
