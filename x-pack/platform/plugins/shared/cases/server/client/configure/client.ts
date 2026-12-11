/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pMap from 'p-map';
import Boom from '@hapi/boom';

import type { SavedObject } from '@kbn/core/server';
import { SavedObjectsUtils } from '@kbn/core/server';
import type { FindActionResult } from '@kbn/actions-plugin/server/types';
import type { ActionType } from '@kbn/actions-plugin/common';
import { CasesConnectorFeatureId } from '@kbn/actions-plugin/common';
import type {
  Configuration,
  ConfigurationAttributes,
  Configurations,
  ConnectorMappings,
  CustomFieldsConfiguration,
  TemplatesConfiguration,
} from '../../../common/types/domain';
import type {
  ConfigurationPatchRequest,
  ConfigurationRequest,
  ConnectorMappingResponse,
  GetConfigurationFindRequest,
} from '../../../common/types/api';
import {
  ConfigurationPatchRequestSchema,
  ConfigurationRequestSchema,
  GetConfigurationFindRequestSchema,
  FindActionConnectorResponseSchema,
} from '../../../common/types/api';
import { decodeWithExcessOrThrowZod, decodeOrThrowZod } from '../../common/runtime_types';
import {
  MAX_CONCURRENT_SEARCHES,
  MAX_SUPPORTED_CONNECTORS_RETURNED,
} from '../../../common/constants';
import { createCaseError } from '../../common/error';
import type { CasesClientInternal } from '../client_internal';
import type { CasesClientArgs } from '../types';
import { getMappings } from './get_mappings';

import { Operations } from '../../authorization';
import { combineAuthorizedAndOwnerFilter, transformTemplateCustomFields } from '../utils';
import type { MappingsArgs, CreateMappingsArgs, UpdateMappingsArgs } from './types';
import { createMappings } from './create_mappings';
import { updateMappings } from './update_mappings';
import { ConfigurationSchema, ConfigurationsSchema } from '../../../common/types/domain';
import {
  validateDuplicatedKeysInRequest,
  validateDuplicatedObservableTypesInRequest,
  validateObservableTypeSettingsInRequest,
  pruneObservableTypeSettings,
} from '../validators';
import {
  validateCustomFieldTypesInRequest,
  validateTemplatesCustomFieldsInRequest,
} from './validators';
import { LICENSING_CASE_ASSIGNMENT_FEATURE } from '../../common/constants';
import {
  assertCanStoreExtractObservables,
  assertCanStoreObservableTypeSettings,
} from '../../common/assert_can_store_extract_observables';
import { OWNER_INFO } from '../../../common/constants/owners';
import type { Owner } from '../../../common/constants/types';
import { ensureGlobalFieldDefinitions } from './ensure_field_definitions';

/**
 * Defines the internal helper functions.
 *
 * @ignore
 */
export interface InternalConfigureSubClient {
  getMappings(params: MappingsArgs): Promise<ConnectorMappingResponse | null>;
  createMappings(params: CreateMappingsArgs): Promise<ConnectorMappingResponse>;
  updateMappings(params: UpdateMappingsArgs): Promise<ConnectorMappingResponse>;
}

/**
 * This is the public API for interacting with the connector configuration for cases.
 */
export interface ConfigureSubClient {
  /**
   * Retrieves the external connector configuration for a particular case owner.
   */
  get(params?: GetConfigurationFindRequest): Promise<Configurations>;
  /**
   * Retrieves the valid external connectors supported by the cases plugin.
   */
  getConnectors(): Promise<FindActionResult[]>;

  /**
   * Updates a particular configuration with new values.
   *
   * @param configurationId the ID of the configuration to update
   * @param configurations the new configuration parameters
   */
  update(
    configurationId: string,
    configurations: ConfigurationPatchRequest
  ): Promise<Configuration>;

  /**
   * Creates a configuration if one does not already exist. If one exists it is deleted and a new one is created.
   */
  create(configuration: ConfigurationRequest): Promise<Configuration>;
}

/**
 * validate templates in configuration
 */
const validateTemplates = async ({
  templates,
  clientArgs,
  customFields,
}: {
  templates: TemplatesConfiguration | undefined;
  clientArgs: CasesClientArgs;
  customFields: CustomFieldsConfiguration | undefined;
}) => {
  const { licensingService } = clientArgs.services;

  validateDuplicatedKeysInRequest({
    requestFields: templates,
    fieldName: 'templates',
  });

  if (templates && templates.length) {
    /**
     * Assign users to a template is only available to Platinum+
     */
    const hasAssigneesInTemplate = templates.some((template) =>
      Boolean(template.caseFields?.assignees && template.caseFields?.assignees.length > 0)
    );

    const hasPlatinumLicenseOrGreater = await licensingService.isAtLeastPlatinum();

    if (hasAssigneesInTemplate && !hasPlatinumLicenseOrGreater) {
      throw Boom.forbidden(
        'In order to assign users to cases, you must be subscribed to an Elastic Platinum license'
      );
    }

    if (hasAssigneesInTemplate) {
      licensingService.notifyUsage(LICENSING_CASE_ASSIGNMENT_FEATURE);
    }

    validateTemplatesCustomFieldsInRequest({
      templates,
      customFieldsConfiguration: customFields,
    });
  }
};

/**
 * Rejects an extractObservables value of true, in the configuration or in one of its templates,
 * when the owner cannot auto-extract observables. A value that is already stored as true is kept.
 */
const assertConfigurationCanStoreExtractObservables = ({
  owner,
  request,
  stored,
}: {
  owner: string;
  request: { extractObservables?: boolean; templates?: TemplatesConfiguration };
  stored?: { extractObservables?: boolean; templates?: TemplatesConfiguration };
}): void => {
  const { extractObservables, templates } = request;

  if (stored?.extractObservables !== true) {
    assertCanStoreExtractObservables({ owner, extractObservables });
  }

  templates?.forEach(({ key, caseFields }) => {
    const storedTemplate = stored?.templates?.find((template) => template.key === key);

    if (storedTemplate?.caseFields?.settings?.extractObservables !== true) {
      assertCanStoreExtractObservables({
        owner,
        extractObservables: caseFields?.settings?.extractObservables,
      });
    }
  });
};

/**
 * These functions should not be exposed on the plugin contract. They are for internal use to support the CRUD of
 * configurations.
 *
 * @ignore
 */
export const createInternalConfigurationSubClient = (
  clientArgs: CasesClientArgs
): InternalConfigureSubClient => {
  const configureSubClient: InternalConfigureSubClient = {
    getMappings: (params: MappingsArgs) => getMappings(params, clientArgs),
    createMappings: (params: CreateMappingsArgs) => createMappings(params, clientArgs),
    updateMappings: (params: UpdateMappingsArgs) => updateMappings(params, clientArgs),
  };

  return Object.freeze(configureSubClient);
};

/**
 * Creates an API object for interacting with the configuration entities
 *
 * @ignore
 */
export const createConfigurationSubClient = (
  clientArgs: CasesClientArgs,
  casesInternalClient: CasesClientInternal
): ConfigureSubClient => {
  return Object.freeze({
    get: (params?: GetConfigurationFindRequest) => get(params, clientArgs, casesInternalClient),
    getConnectors: () => getConnectors(clientArgs),
    update: (configurationId: string, configuration: ConfigurationPatchRequest) =>
      update(configurationId, configuration, clientArgs, casesInternalClient),
    create: (configuration: ConfigurationRequest) =>
      create(configuration, clientArgs, casesInternalClient),
  });
};

export async function get(
  params: GetConfigurationFindRequest = {},
  clientArgs: CasesClientArgs,
  casesClientInternal: CasesClientInternal
): Promise<Configurations> {
  const {
    unsecuredSavedObjectsClient,
    services: { caseConfigureService },
    logger,
    authorization,
  } = clientArgs;

  try {
    const queryParams = decodeWithExcessOrThrowZod(GetConfigurationFindRequestSchema)(params);

    const { filter: authorizationFilter, ensureSavedObjectsAreAuthorized } =
      await authorization.getAuthorizationFilter(Operations.findConfigurations);

    const filter = combineAuthorizedAndOwnerFilter(
      queryParams.owner,
      authorizationFilter,
      Operations.findConfigurations.savedObjectType
    );

    let error: string | null = null;
    const myCaseConfigure = await caseConfigureService.find({
      unsecuredSavedObjectsClient,
      options: { filter },
    });

    ensureSavedObjectsAreAuthorized(
      myCaseConfigure.saved_objects.map((configuration) => ({
        id: configuration.id,
        owner: configuration.attributes.owner,
      }))
    );

    const configurations = await pMap(
      myCaseConfigure.saved_objects,
      async (configuration: SavedObject<ConfigurationAttributes>) => {
        const { connector, ...caseConfigureWithoutConnector } = configuration?.attributes ?? {
          connector: null,
        };

        let mappings: ConnectorMappingResponse | null = null;

        if (connector != null) {
          try {
            mappings = await casesClientInternal.configuration.getMappings({
              connector,
            });
          } catch (e) {
            error = e.isBoom
              ? e.output.payload.message
              : `Failed to retrieve mapping for ${connector.name}`;
          }
        }

        return {
          ...caseConfigureWithoutConnector,
          connector,
          extractObservables: caseConfigureWithoutConnector.extractObservables,
          mappings: mappings != null ? mappings.mappings : [],
          version: configuration.version ?? '',
          error,
          id: configuration.id,
        };
      }
    );

    return decodeOrThrowZod(ConfigurationsSchema)(configurations);
  } catch (error) {
    throw createCaseError({ message: `Failed to get case configure: ${error}`, error, logger });
  }
}

export async function getConnectors({
  actionsClient,
  logger,
}: CasesClientArgs): Promise<FindActionResult[]> {
  try {
    const actionTypes = (await actionsClient.listTypes()).reduce(
      (types, type) => {
        types[type.id] = type;
        return types;
      },
      {} as Record<string, ActionType>
    );

    const res = (await actionsClient.getAll())
      .filter((action) => isConnectorSupported(action, actionTypes))
      .slice(0, MAX_SUPPORTED_CONNECTORS_RETURNED);

    return decodeOrThrowZod(FindActionConnectorResponseSchema)(res);
  } catch (error) {
    throw createCaseError({ message: `Failed to get connectors: ${error}`, error, logger });
  }
}

function isConnectorSupported(
  action: FindActionResult,
  actionTypes: Record<string, ActionType>
): boolean {
  return (
    (actionTypes[action.actionTypeId]?.supportedFeatureIds ?? []).includes(
      CasesConnectorFeatureId
    ) && actionTypes[action.actionTypeId]?.enabledInLicense
  );
}

/**
 * Validates the settings of a patch request against the observable types that the configuration has
 * after the request. Returns the stored settings without the ones of the custom types that the
 * request deletes, or `undefined` when the stored settings stay as they are. Pruning that removes
 * nothing returns `undefined`, so a request does not write a settings attribute that did not change.
 */
const validateAndPruneObservableTypeSettings = ({
  request,
  stored,
}: {
  request: Pick<ConfigurationPatchRequest, 'observableTypes' | 'observableTypeSettings'>;
  stored: Pick<ConfigurationAttributes, 'observableTypes' | 'observableTypeSettings'>;
}) => {
  const observableTypes = request.observableTypes ?? stored.observableTypes;

  validateObservableTypeSettingsInRequest({
    observableTypes,
    observableTypeSettings: request.observableTypeSettings,
  });

  if (request.observableTypes === undefined || request.observableTypeSettings !== undefined) {
    return undefined;
  }

  const storedSettings = stored.observableTypeSettings ?? [];
  const prunedSettings = pruneObservableTypeSettings({
    observableTypes,
    observableTypeSettings: storedSettings,
  });

  return prunedSettings.length === storedSettings.length ? undefined : prunedSettings;
};

export async function update(
  configurationId: string,
  req: ConfigurationPatchRequest,
  clientArgs: CasesClientArgs,
  casesClientInternal: CasesClientInternal
): Promise<Configuration> {
  const {
    services: { caseConfigureService, fieldDefinitionsService },
    logger,
    unsecuredSavedObjectsClient,
    user,
    authorization,
  } = clientArgs;

  try {
    const request = decodeWithExcessOrThrowZod(ConfigurationPatchRequestSchema)(req);

    validateDuplicatedKeysInRequest({
      requestFields: request.customFields,
      fieldName: 'customFields',
    });

    validateDuplicatedObservableTypesInRequest({
      requestFields: request.observableTypes,
    });

    const { version, templates, ...queryWithoutVersion } = request;

    const configuration = await caseConfigureService.get({
      unsecuredSavedObjectsClient,
      configurationId,
    });

    // Authorize before any check that reads the stored configuration, so that an error does not
    // reveal data of an owner the caller cannot access.
    await authorization.ensureAuthorized({
      operation: Operations.updateConfiguration,
      entities: [{ owner: configuration.attributes.owner, id: configuration.id }],
    });

    const prunedObservableTypeSettings = validateAndPruneObservableTypeSettings({
      request,
      stored: configuration.attributes,
    });

    validateCustomFieldTypesInRequest({
      requestCustomFields: request.customFields,
      originalCustomFields: configuration.attributes.customFields,
    });

    // Templates are only rewritten when the patch touches them or the custom fields they mirror;
    // otherwise unrelated patches (e.g. workflow tags only) would wipe the stored templates.
    const updatedTemplates =
      templates === undefined && request.customFields === undefined
        ? undefined
        : transformTemplateCustomFields({
            templates: templates ?? configuration.attributes.templates,
            customFields: request.customFields,
          });

    await validateTemplates({
      templates: updatedTemplates,
      clientArgs,
      customFields: request.customFields,
    });

    if (version !== configuration.version) {
      throw Boom.conflict(
        'This configuration has been updated. Please refresh before saving additional updates.'
      );
    }

    assertConfigurationCanStoreExtractObservables({
      owner: configuration.attributes.owner,
      request: { extractObservables: request.extractObservables, templates },
      stored: configuration.attributes,
    });

    assertCanStoreObservableTypeSettings({
      owner: configuration.attributes.owner,
      observableTypeSettings: request.observableTypeSettings,
    });

    let error = null;
    const updateDate = new Date().toISOString();
    let mappings: ConnectorMappings = [];
    const { connector, ...queryWithoutVersionAndConnector } = queryWithoutVersion;

    try {
      const resMappings = await casesClientInternal.configuration.getMappings({
        connector: connector != null ? connector : configuration.attributes.connector,
      });

      mappings = resMappings !== null ? resMappings.mappings : [];

      if (connector != null) {
        if (resMappings !== null) {
          mappings = (
            await casesClientInternal.configuration.updateMappings({
              connector,
              mappingId: resMappings.id,
              refresh: false,
            })
          ).mappings;
        } else {
          mappings = (
            await casesClientInternal.configuration.createMappings({
              connector,
              owner: configuration.attributes.owner,
              refresh: false,
            })
          ).mappings;
        }
      }
    } catch (e) {
      error = e.isBoom
        ? e.output.payload.message
        : `Error creating mapping for ${
            connector != null ? connector.name : configuration.attributes.connector.name
          }`;
    }

    // Linked field definitions are ensured BEFORE the configuration is persisted so a
    // configured v1 custom field can never become active without its v2 definition; a
    // linkage failure fails the whole update (addendum A1). Runs regardless of the
    // templates feature flag — the definition substrate must stay consistent either way.
    // Skipped entirely when the patch omits customFields: the pre-patch set is already
    // linked (a no-op), and re-running it would re-validate every existing link on writes
    // that never touch custom fields (e.g. a connector-only patch) — a link that's since
    // gone stale (imported duplicate legacyKey, etc.) would then block an unrelated edit.
    if (request.customFields !== undefined) {
      await ensureGlobalFieldDefinitions({
        owner: configuration.attributes.owner,
        spaceId: clientArgs.spaceId,
        customFields: request.customFields,
        fieldDefinitionsService,
        logger,
      });
    }

    const patch = await caseConfigureService.patch({
      unsecuredSavedObjectsClient,
      configurationId: configuration.id,
      updatedAttributes: {
        ...queryWithoutVersionAndConnector,
        ...(prunedObservableTypeSettings && {
          observableTypeSettings: prunedObservableTypeSettings,
        }),
        ...(updatedTemplates && { templates: updatedTemplates }),
        ...(connector != null && { connector }),
        updated_at: updateDate,
        updated_by: user,
      },
      originalConfiguration: configuration,
    });

    const merged = {
      ...configuration.attributes,
      ...patch.attributes,
    };

    const res = {
      ...merged,
      connector: patch.attributes.connector ?? configuration.attributes.connector,
      extractObservables: merged.extractObservables,
      mappings,
      version: patch.version ?? '',
      error,
      id: patch.id,
    };

    return decodeOrThrowZod(ConfigurationSchema)(res);
  } catch (error) {
    throw createCaseError({
      message: `Failed to get patch configure in route: ${error}`,
      error,
      logger,
    });
  }
}

export async function create(
  configRequest: ConfigurationRequest,
  clientArgs: CasesClientArgs,
  casesClientInternal: CasesClientInternal
): Promise<Configuration> {
  const {
    unsecuredSavedObjectsClient,
    services: { caseConfigureService, fieldDefinitionsService },
    logger,
    user,
    authorization,
  } = clientArgs;

  try {
    const validatedConfigurationRequest = decodeWithExcessOrThrowZod(ConfigurationRequestSchema)(
      configRequest
    );

    validateDuplicatedKeysInRequest({
      requestFields: validatedConfigurationRequest.customFields,
      fieldName: 'customFields',
    });

    await validateTemplates({
      templates: validatedConfigurationRequest.templates,
      clientArgs,
      customFields: validatedConfigurationRequest.customFields,
    });

    validateDuplicatedObservableTypesInRequest({
      requestFields: validatedConfigurationRequest.observableTypes,
    });

    validateObservableTypeSettingsInRequest({
      observableTypes: validatedConfigurationRequest.observableTypes,
      observableTypeSettings: validatedConfigurationRequest.observableTypeSettings,
    });

    let error = null;

    const { filter: authorizationFilter, ensureSavedObjectsAreAuthorized } =
      await authorization.getAuthorizationFilter(
        /**
         * The operation is createConfiguration because the procedure is part of
         * the create route. The user should have all
         * permissions to delete the results.
         */
        Operations.createConfiguration
      );

    const filter = combineAuthorizedAndOwnerFilter(
      validatedConfigurationRequest.owner,
      authorizationFilter,
      Operations.createConfiguration.savedObjectType
    );

    const myCaseConfigure = await caseConfigureService.find({
      unsecuredSavedObjectsClient,
      options: { filter },
    });

    ensureSavedObjectsAreAuthorized(
      myCaseConfigure.saved_objects.map((conf) => ({
        id: conf.id,
        owner: conf.attributes.owner,
      }))
    );

    const savedObjectID = SavedObjectsUtils.generateId();

    await authorization.ensureAuthorized({
      operation: Operations.createConfiguration,
      entities: [{ owner: validatedConfigurationRequest.owner, id: savedObjectID }],
    });

    assertConfigurationCanStoreExtractObservables({
      owner: validatedConfigurationRequest.owner,
      request: validatedConfigurationRequest,
    });

    assertCanStoreObservableTypeSettings({
      owner: validatedConfigurationRequest.owner,
      observableTypeSettings: validatedConfigurationRequest.observableTypeSettings,
    });

    // Ensure linked field definitions BEFORE deleting any existing configuration and BEFORE
    // persisting the new one (addendum A1): a linkage failure (definition cap reached, malformed
    // link, failed definition write) is fatal to the create, and running it after the deletion
    // below would destroy the caller's active configuration when the replacement is rejected.
    // An orphaned inactive definition when a later delete/post fails is an accepted trade-off —
    // strictly safer than losing the active configuration. Must stay after ensureAuthorized
    // above (it performs unsecured SO writes). Runs regardless of the templates feature flag.
    await ensureGlobalFieldDefinitions({
      owner: validatedConfigurationRequest.owner,
      spaceId: clientArgs.spaceId,
      customFields: validatedConfigurationRequest.customFields ?? [],
      fieldDefinitionsService,
      logger,
    });

    if (myCaseConfigure.saved_objects.length > 0) {
      const deleteConfigurationMapper = async (c: SavedObject<ConfigurationAttributes>) =>
        caseConfigureService.delete({
          unsecuredSavedObjectsClient,
          configurationId: c.id,
          refresh: false,
        });

      // Ensuring we don't have too many concurrent deletions running.
      await pMap(myCaseConfigure.saved_objects, deleteConfigurationMapper, {
        concurrency: MAX_CONCURRENT_SEARCHES,
      });
    }

    const creationDate = new Date().toISOString();
    let mappings: ConnectorMappings = [];

    try {
      mappings = (
        await casesClientInternal.configuration.createMappings({
          connector: validatedConfigurationRequest.connector,
          owner: validatedConfigurationRequest.owner,
          refresh: false,
        })
      ).mappings;
    } catch (e) {
      error = e.isBoom
        ? e.output.payload.message
        : `Error creating mapping for ${validatedConfigurationRequest.connector.name}`;
    }

    const post = await caseConfigureService.post({
      unsecuredSavedObjectsClient,
      attributes: {
        ...validatedConfigurationRequest,
        customFields: validatedConfigurationRequest.customFields ?? [],
        templates: validatedConfigurationRequest.templates ?? [],
        connector: validatedConfigurationRequest.connector,
        created_at: creationDate,
        created_by: user,
        updated_at: null,
        updated_by: null,
        observableTypes: validatedConfigurationRequest.observableTypes ?? [],
        extractObservables:
          validatedConfigurationRequest.extractObservables ??
          OWNER_INFO[validatedConfigurationRequest.owner as Owner]?.features.observables
            .autoExtractDefault ??
          false,
        workflowTags: validatedConfigurationRequest.workflowTags ?? [],
      },
      id: savedObjectID,
    });

    const res = {
      ...post.attributes,
      // Reserve for future implementations
      connector: post.attributes.connector,
      mappings,
      version: post.version ?? '',
      error,
      id: post.id,
    };

    return decodeOrThrowZod(ConfigurationSchema)(res);
  } catch (error) {
    throw createCaseError({
      message: `Failed to create case configuration: ${error}`,
      error,
      logger,
    });
  }
}
