/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { i18n } from '@kbn/i18n';
import type { LicensingPluginSetup } from '@kbn/licensing-plugin/server';
import type { RunContext, TaskManagerSetupContract } from '@kbn/task-manager-plugin/server';
import { TaskCost } from '@kbn/task-manager-plugin/server';
import { ACTION_TYPE_SOURCES } from '@kbn/actions-types';
import { TaskTypeGroup } from '@kbn/task-manager-plugin/server/task';
import type { ConnectorSpec } from '@kbn/connector-specs';
import type { ActionType as CommonActionType } from '../common';
import { areValidFeatures, MAX_FEATURE_ID_LENGTH } from '../common';
import type { ActionsConfigurationUtilities } from './actions_config';
import type { ActionExecutionSourceType, ILicenseState, TaskRunnerFactory } from './lib';
import { getActionTypeFeatureUsageName } from './lib';
import type {
  ActionType,
  ActionTypeConfig,
  ActionTypeParams,
  ActionTypeSecrets,
  InMemoryConnector,
} from './types';
import {
  DEFAULT_CONNECTOR_SPEC_VERSION,
  findSpecVersion,
  isExactSpecVersion,
  parseSpecVersion,
} from './lib/resolve_connector_spec_version';
import { SpecVersionUnavailableError } from './lib/errors';
import { serializeSpecSummary } from './specs_client/lib/serialize_spec_summary';
import { isSandboxCapableConnectorType } from './application/connector/lib/is_sandbox_capable_connector';

interface ParsedVersion {
  major: number;
  minor: number;
}

const findLatestVersionForMajor = (
  versions: Map<string, ActionType>,
  targetMajor: number
): string | undefined => {
  let latestVersion: string | undefined;
  let latestMinor: number | undefined;

  for (const version of versions.keys()) {
    const parsed = parseSpecVersion(version);
    if (parsed?.minor === undefined || parsed.major !== targetMajor) {
      continue;
    }
    if (latestMinor === undefined || parsed.minor > latestMinor) {
      latestVersion = version;
      latestMinor = parsed.minor;
    }
  }

  return latestVersion;
};

const findDefaultDisplayVersion = (versions: Map<string, ActionType>): string => {
  const latestV1 = findLatestVersionForMajor(versions, 1);
  if (latestV1) {
    return latestV1;
  }

  let latestVersion: string | undefined;
  let latestMajor: number | undefined;
  let latestMinor: number | undefined;

  for (const version of versions.keys()) {
    const parsed = parseSpecVersion(version);
    if (parsed?.minor === undefined) {
      continue;
    }
    if (
      latestMajor === undefined ||
      parsed.major > latestMajor ||
      (parsed.major === latestMajor && parsed.minor > (latestMinor ?? -1))
    ) {
      latestVersion = version;
      latestMajor = parsed.major;
      latestMinor = parsed.minor;
    }
  }

  if (!latestVersion) {
    throw new Error('Versioned connector type has no spec versions.');
  }
  return latestVersion;
};

const buildVersionedSummary = (
  initial: ActionType,
  versions: Map<string, ActionType>,
  specs: Map<string, ConnectorSpec>
): ActionType => {
  const defaultType = versions.get(findDefaultDisplayVersion(versions))!;
  const loadedTypes = [...versions.values()];
  const authLists = loadedTypes.map((type) => type.sandboxSupportedAuthTypes ?? []);
  const sandboxSupportedAuthTypes = (defaultType.sandboxSupportedAuthTypes ?? []).filter(
    (authType) => authLists.every((list) => list.includes(authType))
  );

  return {
    ...defaultType,
    name: initial.name,
    description: initial.description,
    minimumLicenseRequired: initial.minimumLicenseRequired,
    supportedFeatureIds: initial.supportedFeatureIds,
    isExperimental: initial.isExperimental,
    source: initial.source,
    specs,
    // Summary-level sandbox hooks get no pin, so the intersection never grants more than any loaded version declares.
    sandboxSupportedAuthTypes,
    getSandboxHosts: (args) => {
      const hostLists = loadedTypes.map((type) => type.getSandboxHosts?.(args) ?? []);
      return (defaultType.getSandboxHosts?.(args) ?? []).filter((host) =>
        hostLists.every((list) => list.includes(host))
      );
    },
  };
};

export interface ActionTypeRegistryOpts {
  licensing: LicensingPluginSetup;
  taskManager: TaskManagerSetupContract;
  taskRunnerFactory: TaskRunnerFactory;
  actionsConfigUtils: ActionsConfigurationUtilities;
  licenseState: ILicenseState;
  inMemoryConnectors: InMemoryConnector[];
}

interface ListOpts {
  featureId?: string;
  exposeValidation?: boolean;
  sandboxCapableOnly?: boolean;
}

export class ActionTypeRegistry {
  private readonly taskManager: TaskManagerSetupContract;
  private readonly actionTypes: Map<string, ActionType> = new Map();
  private readonly actionTypeVersions: Map<string, Map<string, ActionType>> = new Map();
  private readonly unbuildableSpecVersions: Map<string, Set<string>> = new Map();
  private readonly taskRunnerFactory: TaskRunnerFactory;
  private readonly actionsConfigUtils: ActionsConfigurationUtilities;
  private readonly licenseState: ILicenseState;
  private readonly inMemoryConnectors: InMemoryConnector[];
  private readonly licensing: LicensingPluginSetup;

  constructor(constructorParams: ActionTypeRegistryOpts) {
    this.taskManager = constructorParams.taskManager;
    this.taskRunnerFactory = constructorParams.taskRunnerFactory;
    this.actionsConfigUtils = constructorParams.actionsConfigUtils;
    this.licenseState = constructorParams.licenseState;
    this.inMemoryConnectors = constructorParams.inMemoryConnectors;
    this.licensing = constructorParams.licensing;
  }

  /**
   * Returns if the action type registry has the given action type registered
   */
  public has(id: string) {
    return this.actionTypes.has(id);
  }

  /**
   * Throws error if action type is not enabled.
   */
  public ensureActionTypeEnabled(id: string) {
    this.actionsConfigUtils.ensureActionTypeEnabled(id);
    // Important to happen last because the function will notify of feature usage at the
    // same time and it shouldn't notify when the action type isn't enabled
    this.licenseState.ensureLicenseForActionType(this.getRegisteredActionType(id));
  }

  /**
   * Returns true if action type is enabled in the config and a valid license is used.
   */
  public isActionTypeEnabled(
    id: string,
    options: { notifyUsage: boolean } = { notifyUsage: false }
  ) {
    return (
      this.actionsConfigUtils.isActionTypeEnabled(id) &&
      this.licenseState.isLicenseValidForActionType(this.getRegisteredActionType(id), options)
        .isValid === true
    );
  }

  /**
   * Returns true if action type is enabled or preconfigured.
   * An action type can be disabled but used with a preconfigured action.
   * This does not apply to system actions as those can be disabled.
   */
  public isActionExecutable(
    actionId: string,
    actionTypeId: string,
    options: { notifyUsage: boolean } = { notifyUsage: false }
  ) {
    const validLicense = this.licenseState.isLicenseValidForActionType(
      this.getRegisteredActionType(actionTypeId),
      options
    ).isValid;
    if (validLicense === false) return false;

    const actionTypeEnabled = this.isActionTypeEnabled(actionTypeId, options);
    const inMemoryConnector = this.inMemoryConnectors.find(
      (connector) => connector.id === actionId
    );

    return (
      actionTypeEnabled ||
      (!actionTypeEnabled &&
        (inMemoryConnector?.isPreconfigured === true || inMemoryConnector?.isSystemAction === true))
    );
  }

  /**
   * Returns true if the action type is a system action type
   */
  public isSystemActionType = (actionTypeId: string): boolean =>
    Boolean(this.actionTypes.get(actionTypeId)?.isSystemActionType);

  /**
   * Returns true if the action type is defined by a connector spec
   */
  public isSpecActionType = (actionTypeId: string): boolean =>
    this.actionTypes.get(actionTypeId)?.source === ACTION_TYPE_SOURCES.spec;

  /**
   * Returns true if the connector type has a sub-feature type defined
   */
  public hasSubFeature = (actionTypeId: string): boolean =>
    Boolean(this.actionTypes.get(actionTypeId)?.subFeature);

  /**
   * Returns the kibana privileges
   */
  public getActionKibanaPrivileges<Params extends ActionTypeParams = ActionTypeParams>(
    actionTypeId: string,
    params?: Params,
    source?: ActionExecutionSourceType
  ): string[] {
    const actionType = this.actionTypes.get(actionTypeId);

    if (!actionType?.isSystemActionType && !actionType?.subFeature) {
      return [];
    }
    return actionType?.getKibanaPrivileges?.({ params, source }) ?? [];
  }

  /**
   * Registers an action type or adds spec versions to an existing spec-backed type.
   */
  public register<
    Config extends ActionTypeConfig = ActionTypeConfig,
    Secrets extends ActionTypeSecrets = ActionTypeSecrets,
    Params extends ActionTypeParams = ActionTypeParams,
    ExecutorResultData = void,
  >(actionType: ActionType<Config, Secrets, Params, ExecutorResultData>) {
    const registeredActionType = this.actionTypes.get(actionType.id);
    const hasVersionedSpecs =
      registeredActionType?.specs !== undefined && registeredActionType?.specs?.size > 0;

    const { specs } = actionType;

    // A versioned type owns its versions via `registerNewVersion` and is never overwritten by `register`.
    if (
      registeredActionType &&
      (this.actionTypeVersions.has(actionType.id) || !hasVersionedSpecs || !specs?.size)
    ) {
      throw new Error(
        i18n.translate(
          'xpack.actions.actionTypeRegistry.register.duplicateActionTypeErrorMessage',
          {
            defaultMessage: 'Action type "{id}" is already registered.',
            values: {
              id: actionType.id,
            },
          }
        )
      );
    }

    if (registeredActionType && specs) {
      for (const version of specs.keys()) {
        if (registeredActionType.specs?.has(version)) {
          throw new Error(
            i18n.translate(
              'xpack.actions.actionTypeRegistry.register.duplicateSpecVersionErrorMessage',
              {
                defaultMessage:
                  'Skipping catalog connector "{id}" version "{version}": type is already registered.',
                values: { id: actionType.id, version },
              }
            )
          );
        }
      }
    }

    this.validateActionType(actionType as unknown as ActionType);

    const maxAttempts = this.actionsConfigUtils.getMaxAttempts({
      actionTypeId: actionType.id,
      actionTypeMaxAttempts: actionType.maxAttempts,
    });

    // Runs before any state change, so a throw here leaves the type unregistered.
    // No need to notify usage on basic action types
    if (actionType.minimumLicenseRequired !== 'basic') {
      this.licensing.featureUsage.register(
        getActionTypeFeatureUsageName(actionType as unknown as ActionType),
        actionType.minimumLicenseRequired
      );
    }

    this.actionTypes.set(actionType.id, {
      ...actionType,
      ...(specs && { specs: new Map([...(registeredActionType?.specs ?? []), ...specs]) }),
    } as unknown as ActionType);

    // Skip task type registration for new connectors without execute/params or for already registered connectors
    if (!registeredActionType && actionType.executor && actionType.validate.params) {
      this.taskManager.registerTaskDefinitions({
        [`actions:${actionType.id}`]: {
          title: actionType.name,
          maxAttempts,
          cost: TaskCost.Tiny,
          taskTypeGroup: TaskTypeGroup.Actions,
          createTaskRunner: (context: RunContext) => this.taskRunnerFactory.create(context),
        },
      });
    }
  }

  /**
   * Registers an exact `major.minor` spec version for a connector type.
   * Adding an already registered version is a no-op.
   */
  public registerNewVersion<
    Config extends ActionTypeConfig = ActionTypeConfig,
    Secrets extends ActionTypeSecrets = ActionTypeSecrets,
    Params extends ActionTypeParams = ActionTypeParams,
    ExecutorResultData = void,
  >(actionType: ActionType<Config, Secrets, Params, ExecutorResultData>, version: string): void {
    const { id } = actionType;
    if (!actionType.spec) {
      throw new Error(`Spec version "${version}" of connector type "${id}" has no spec.`);
    }
    if (!isExactSpecVersion(version)) {
      throw new Error(`Spec version "${version}" of connector type "${id}" is not "major.minor".`);
    }

    const existingVersions = this.actionTypeVersions.get(id);
    if (this.actionTypes.has(id) && !existingVersions) {
      throw new Error(
        i18n.translate(
          'xpack.actions.actionTypeRegistry.register.duplicateActionTypeErrorMessage',
          {
            defaultMessage: 'Action type "{id}" is already registered.',
            values: { id },
          }
        )
      );
    }

    if (existingVersions?.has(version)) {
      return;
    }

    if (existingVersions) {
      for (const existing of existingVersions.values()) {
        if (
          Boolean(existing.executor) !== Boolean(actionType.executor) ||
          Boolean(existing.validate.params) !== Boolean(actionType.validate.params)
        ) {
          throw new Error(
            `Spec version "${version}" of connector type "${id}" must match the other versions: all have an executor and params validator, or none do.`
          );
        }
      }
    }

    this.validateActionType(actionType as unknown as ActionType);

    if (!existingVersions) {
      const maxAttempts = this.actionsConfigUtils.getMaxAttempts({
        actionTypeId: id,
        actionTypeMaxAttempts: actionType.maxAttempts,
      });

      // Runs before any state change, so a throw here leaves the type unregistered.
      if (actionType.minimumLicenseRequired !== 'basic') {
        this.licensing.featureUsage.register(
          getActionTypeFeatureUsageName(actionType as unknown as ActionType),
          actionType.minimumLicenseRequired
        );
      }

      const specs = new Map<string, ConnectorSpec>([[version, actionType.spec]]);
      const versionEntry = { ...actionType, specs } as unknown as ActionType;
      const versions = new Map<string, ActionType>([[version, versionEntry]]);

      this.actionTypeVersions.set(id, versions);
      this.actionTypes.set(id, buildVersionedSummary(versionEntry, versions, specs));

      if (actionType.executor && actionType.validate.params) {
        this.taskManager.registerTaskDefinitions({
          [`actions:${id}`]: {
            title: actionType.name,
            maxAttempts,
            cost: TaskCost.Tiny,
            taskTypeGroup: TaskTypeGroup.Actions,
            createTaskRunner: (context: RunContext) => this.taskRunnerFactory.create(context),
          },
        });
      }
      return;
    }

    const existingSummary = this.actionTypes.get(id)!;
    const specs = existingSummary.specs!;
    specs.set(version, actionType.spec);
    existingVersions.set(version, { ...actionType, specs } as unknown as ActionType);
    this.actionTypes.set(id, buildVersionedSummary(existingSummary, existingVersions, specs));
  }

  /**
   * Records a stored spec version that this node could not build.
   * A built version registered via `registerNewVersion` always wins over a mark.
   */
  public markUnbuildableVersion(id: string, version: string): void {
    let marked = this.unbuildableSpecVersions.get(id);
    if (!marked) {
      marked = new Set();
      this.unbuildableSpecVersions.set(id, marked);
    }
    marked.add(version);
  }

  /**
   * Returns true if the exact spec version is registered for the given connector type.
   */
  public hasVersion(id: string, version: string): boolean {
    return this.actionTypeVersions.get(id)?.has(version) ?? false;
  }

  /**
   * Returns the latest registered `major.minor` per major for a versioned connector type.
   */
  public getLatestVersions(id: string): Record<string, string> {
    const versions = this.actionTypeVersions.get(id);
    if (!versions) {
      return {};
    }

    const latestPerMajor = new Map<number, ParsedVersion>();
    for (const version of versions.keys()) {
      const parsed = parseSpecVersion(version);
      if (parsed?.minor === undefined) {
        continue;
      }
      const existing = latestPerMajor.get(parsed.major);
      if (!existing || parsed.minor > existing.minor) {
        latestPerMajor.set(parsed.major, { major: parsed.major, minor: parsed.minor });
      }
    }

    return Object.fromEntries(
      [...latestPerMajor.values()]
        .sort((left, right) => left.major - right.major)
        .map(({ major, minor }) => [String(major), `${major}.${minor}`])
    );
  }

  /**
   * Returns an action type (or the requested spec version for a versioned type), throws if unavailable.
   * When `version` is omitted, returns the registered summary entry (newest 1.y if loaded), unless
   * `requireMajorOne` is set, which throws `not_loaded` when no 1.y version is loaded.
   */
  public get<
    Config extends ActionTypeConfig = ActionTypeConfig,
    Secrets extends ActionTypeSecrets = ActionTypeSecrets,
    Params extends ActionTypeParams = ActionTypeParams,
    ExecutorResultData = void,
  >(
    id: string,
    version?: string,
    options?: { requireMajorOne?: boolean }
  ): ActionType<Config, Secrets, Params, ExecutorResultData> {
    const registered = this.getRegisteredActionType(id);
    const versions = this.actionTypeVersions.get(id);
    if (!versions) {
      return registered as ActionType<Config, Secrets, Params, ExecutorResultData>;
    }

    if (version !== undefined) {
      if (!isExactSpecVersion(version)) {
        throw new SpecVersionUnavailableError({
          reason: 'invalid_version',
          actionTypeId: id,
          specVersion: version,
        });
      }
      const matched = versions.get(version);
      if (matched) {
        return matched as ActionType<Config, Secrets, Params, ExecutorResultData>;
      }
      const isUnbuildable = this.unbuildableSpecVersions.get(id)?.has(version) ?? false;
      throw new SpecVersionUnavailableError({
        reason: isUnbuildable ? 'cannot_build' : 'not_loaded',
        actionTypeId: id,
        specVersion: version,
      });
    }

    if (options?.requireMajorOne) {
      const latestV1 = findLatestVersionForMajor(versions, 1);
      if (!latestV1) {
        throw new SpecVersionUnavailableError({
          reason: 'not_loaded',
          actionTypeId: id,
          specVersion: '1',
        });
      }
      return versions.get(latestV1)! as ActionType<Config, Secrets, Params, ExecutorResultData>;
    }

    return registered as ActionType<Config, Secrets, Params, ExecutorResultData>;
  }

  /**
   * Returns the registered action type entry without resolving a spec version.
   * Throws a 400 if the id is not registered; never throws `SpecVersionUnavailableError`.
   */
  public getRegisteredActionType(id: string): ActionType {
    if (!this.has(id)) {
      throw Boom.badRequest(
        i18n.translate('xpack.actions.actionTypeRegistry.get.missingActionTypeErrorMessage', {
          defaultMessage: 'Action type "{id}" is not registered.',
          values: {
            id,
          },
        })
      );
    }
    return this.actionTypes.get(id)!;
  }

  private validateActionType(actionType: ActionType): void {
    if (!actionType.supportedFeatureIds || actionType.supportedFeatureIds.length === 0) {
      throw new Error(
        i18n.translate('xpack.actions.actionTypeRegistry.register.missingSupportedFeatureIds', {
          defaultMessage:
            'At least one "supportedFeatureId" value must be supplied for connector type "{connectorTypeId}".',
          values: {
            connectorTypeId: actionType.id,
          },
        })
      );
    }

    if (actionType.supportedFeatureIds.some((id) => id.length > MAX_FEATURE_ID_LENGTH)) {
      throw new Error(
        i18n.translate('xpack.actions.actionTypeRegistry.register.featureIdTooLong', {
          defaultMessage:
            'Feature IDs for connector type "{connectorTypeId}" must not exceed {maxLength} characters.',
          values: {
            connectorTypeId: actionType.id,
            maxLength: MAX_FEATURE_ID_LENGTH,
          },
        })
      );
    }

    if (!areValidFeatures(actionType.supportedFeatureIds)) {
      throw new Error(
        i18n.translate('xpack.actions.actionTypeRegistry.register.invalidConnectorFeatureIds', {
          defaultMessage: 'Invalid feature ids "{ids}" for connector type "{connectorTypeId}".',
          values: {
            connectorTypeId: actionType.id,
            ids: actionType.supportedFeatureIds.join(','),
          },
        })
      );
    }

    if (
      !actionType.isSystemActionType &&
      !actionType.subFeature &&
      actionType.getKibanaPrivileges
    ) {
      throw new Error(
        i18n.translate('xpack.actions.actionTypeRegistry.register.invalidKibanaPrivileges', {
          defaultMessage:
            'Kibana privilege authorization is only supported for system actions and action types that are registered under a sub-feature',
        })
      );
    }
  }

  /**
   * Returns a list of registered action types [{ id, name, enabled }], filtered by featureId if provided.
   */
  public list(
    { featureId, exposeValidation, sandboxCapableOnly }: ListOpts = { exposeValidation: false }
  ): CommonActionType[] {
    return Array.from(this.actionTypes)
      .filter(([_, actionType]) => {
        return featureId ? actionType.supportedFeatureIds.includes(featureId) : true;
      })
      .filter(([_, actionType]) =>
        sandboxCapableOnly ? isSandboxCapableConnectorType(actionType) : true
      )
      .map(([actionTypeId, actionType]) => ({
        id: actionTypeId,
        name: actionType.name,
        minimumLicenseRequired: actionType.minimumLicenseRequired,
        enabled: this.isActionTypeEnabled(actionTypeId),
        enabledInConfig: this.actionsConfigUtils.isActionTypeEnabled(actionTypeId),
        enabledInLicense: !!this.licenseState.isLicenseValidForActionType(actionType).isValid,
        supportedFeatureIds: actionType.supportedFeatureIds,
        isSystemActionType: !!actionType.isSystemActionType,
        source: actionType.source || ACTION_TYPE_SOURCES.stack,
        subFeature: actionType.subFeature,
        ...(exposeValidation === true && actionType.validate.params
          ? {
              validate: {
                params: actionType.validate.params,
              },
            }
          : {}),
        isDeprecated: !!actionType.isDeprecated,
        allowMultipleSystemActions: actionType.allowMultipleSystemActions,
        description: actionType.description,
        isExperimental: actionType.isExperimental,
        isTestable: Boolean(actionType.isTestable),
      }))
      .map((type) => {
        const spec = this.getDefaultSpec(type.id);
        return spec ? { ...type, specSummary: serializeSpecSummary({ spec, type }) } : type;
      });
  }

  /**
   * Returns the actions configuration utilities
   */
  public getUtils(): ActionsConfigurationUtilities {
    return this.actionsConfigUtils;
  }

  public getAllTypes(): string[] {
    return [...this.list().map(({ id }) => id)];
  }

  isDeprecated(actionTypeId: string): boolean {
    return Boolean(this.actionTypes.get(actionTypeId)?.isDeprecated);
  }

  /**
   * Returns a requested spec version, or the legacy spec / first registered version if omitted.
   */
  public getSpec(id: string, version?: string): ConnectorSpec | undefined {
    const actionType = this.actionTypes.get(id);
    if (version !== undefined) {
      return actionType?.specs?.get(version);
    }

    return actionType?.spec;
  }

  /**
   * The spec served when no version is requested: the default version's spec when the catalog is
   * enabled and the type has versioned specs, otherwise the legacy spec. Matches `getConnectorSpec`.
   */
  private getDefaultSpec(id: string): ConnectorSpec | undefined {
    const actionType = this.actionTypes.get(id);
    const version = this.actionsConfigUtils.isCatalogEnabled()
      ? findSpecVersion(actionType?.specs, DEFAULT_CONNECTOR_SPEC_VERSION)
      : undefined;
    return version ? actionType?.specs?.get(version) : actionType?.spec;
  }
}
