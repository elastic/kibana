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

const findDefaultSpecVersion = (versions: Iterable<string>): string | undefined => {
  const versionList = Array.from(versions);
  const latestV1 = findSpecVersion(versionList, DEFAULT_CONNECTOR_SPEC_VERSION);
  if (latestV1) {
    return latestV1;
  }

  let highest: { version: string; major: number; minor: number } | undefined;
  for (const version of versionList) {
    const parsed = parseSpecVersion(version);
    if (parsed?.minor === undefined) {
      continue;
    }
    if (
      !highest ||
      parsed.major > highest.major ||
      (parsed.major === highest.major && parsed.minor > highest.minor)
    ) {
      highest = { version, major: parsed.major, minor: parsed.minor };
    }
  }
  return highest?.version;
};

interface VersionedSummaryMetadata {
  name: ActionType['name'];
  description: ActionType['description'];
  minimumLicenseRequired: ActionType['minimumLicenseRequired'];
  supportedFeatureIds: ActionType['supportedFeatureIds'];
  isExperimental: ActionType['isExperimental'];
  source: ActionType['source'];
}

type RegistryEntry =
  | {
      kind: 'plain';
      actionType: ActionType;
    }
  | {
      kind: 'versioned';
      /** Display metadata kept from the first registered version. Undefined when only unbuildable marks exist. */
      metadata?: VersionedSummaryMetadata;
      versions: Map<string, ActionType>;
      unbuildable: Set<string>;
    };

const extractSummaryMetadata = (actionType: ActionType): VersionedSummaryMetadata => ({
  name: actionType.name,
  description: actionType.description,
  minimumLicenseRequired: actionType.minimumLicenseRequired,
  supportedFeatureIds: actionType.supportedFeatureIds,
  isExperimental: actionType.isExperimental,
  source: actionType.source,
});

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
  private readonly entries: Map<string, RegistryEntry> = new Map();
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

  private getSummaryActionType(id: string): ActionType | undefined {
    const entry = this.entries.get(id);
    if (!entry) {
      return undefined;
    }
    if (entry.kind === 'plain') {
      return entry.actionType;
    }
    if (entry.versions.size === 0) {
      return undefined;
    }
    const defaultVersion = findDefaultSpecVersion(entry.versions.keys());
    const defaultType = defaultVersion ? entry.versions.get(defaultVersion) : undefined;
    if (!defaultType) {
      return undefined;
    }
    return entry.metadata ? { ...defaultType, ...entry.metadata } : defaultType;
  }

  /**
   * Returns if the action type registry has the given action type registered
   */
  public has(id: string) {
    const entry = this.entries.get(id);
    return entry !== undefined && (entry.kind === 'plain' || entry.versions.size > 0);
  }

  /**
   * Throws error if action type is not enabled.
   */
  public ensureActionTypeEnabled(id: string) {
    this.actionsConfigUtils.ensureActionTypeEnabled(id);
    // Important to happen last because the function will notify of feature usage at the
    // same time and it shouldn't notify when the action type isn't enabled
    this.licenseState.ensureLicenseForActionType(this.get(id));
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
      this.licenseState.isLicenseValidForActionType(this.get(id), options).isValid === true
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
      this.get(actionTypeId),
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
    Boolean(this.getSummaryActionType(actionTypeId)?.isSystemActionType);

  /**
   * Returns true if the action type is defined by a connector spec
   */
  public isSpecActionType = (actionTypeId: string): boolean =>
    this.getSummaryActionType(actionTypeId)?.source === ACTION_TYPE_SOURCES.spec;

  /**
   * Returns true if the connector type has a sub-feature type defined
   */
  public hasSubFeature = (actionTypeId: string): boolean =>
    Boolean(this.getSummaryActionType(actionTypeId)?.subFeature);

  /**
   * Returns the kibana privileges
   */
  public getActionKibanaPrivileges<Params extends ActionTypeParams = ActionTypeParams>(
    actionTypeId: string,
    params?: Params,
    source?: ActionExecutionSourceType
  ): string[] {
    const actionType = this.getSummaryActionType(actionTypeId);

    if (!actionType?.isSystemActionType && !actionType?.subFeature) {
      return [];
    }
    return actionType?.getKibanaPrivileges?.({ params, source }) ?? [];
  }

  /**
   * Registers a plain action type.
   */
  public register<
    Config extends ActionTypeConfig = ActionTypeConfig,
    Secrets extends ActionTypeSecrets = ActionTypeSecrets,
    Params extends ActionTypeParams = ActionTypeParams,
    ExecutorResultData = void,
  >(actionType: ActionType<Config, Secrets, Params, ExecutorResultData>) {
    if (this.has(actionType.id)) {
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

    const typedActionType = actionType as unknown as ActionType;
    this.validateActionType(typedActionType);

    const maxAttempts = this.actionsConfigUtils.getMaxAttempts({
      actionTypeId: actionType.id,
      actionTypeMaxAttempts: actionType.maxAttempts,
    });

    // Runs before any state change, so a throw here leaves the type unregistered.
    this.registerLicenseUsage(typedActionType);

    this.entries.set(actionType.id, { kind: 'plain', actionType: { ...typedActionType } });
    this.registerTaskDefinition(typedActionType, maxAttempts);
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

    const existingEntry = this.entries.get(id);
    if (existingEntry?.kind === 'plain') {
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

    if (existingEntry?.versions.has(version)) {
      return;
    }

    if (existingEntry && existingEntry.versions.size > 0) {
      for (const existing of existingEntry.versions.values()) {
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

    const typedActionType = actionType as unknown as ActionType;
    this.validateActionType(typedActionType);

    if (!existingEntry || existingEntry.versions.size === 0) {
      const maxAttempts = this.actionsConfigUtils.getMaxAttempts({
        actionTypeId: id,
        actionTypeMaxAttempts: actionType.maxAttempts,
      });

      // Runs before any state change, so a throw here leaves the type unregistered.
      this.registerLicenseUsage(typedActionType);

      const unbuildable = existingEntry?.unbuildable ?? new Set<string>();
      this.entries.set(id, {
        kind: 'versioned',
        metadata: extractSummaryMetadata(typedActionType),
        versions: new Map([[version, { ...typedActionType }]]),
        unbuildable,
      });
      this.registerTaskDefinition(typedActionType, maxAttempts);
      return;
    }

    existingEntry.versions.set(version, { ...typedActionType });
  }

  /**
   * Returns true when the id was registered through `registerNewVersion`.
   */
  public isVersioned(id: string): boolean {
    const entry = this.entries.get(id);
    return entry?.kind === 'versioned' && entry.versions.size > 0;
  }

  /**
   * Returns true when the given spec version of a versioned type is loaded.
   */
  public hasVersion(id: string, version: string): boolean {
    const entry = this.entries.get(id);
    return entry?.kind === 'versioned' && entry.versions.has(version);
  }

  /**
   * Returns the loaded spec versions of a versioned type, or an empty array for plain or unknown ids.
   */
  public getVersions(id: string): readonly string[] {
    const entry = this.entries.get(id);
    return entry?.kind === 'versioned' ? Array.from(entry.versions.keys()) : [];
  }

  /**
   * Records a stored spec version that this node could not build.
   * A built version registered via `registerNewVersion` always wins over a mark.
   */
  public markUnbuildableVersion(id: string, version: string): void {
    const existingEntry = this.entries.get(id);
    if (!existingEntry) {
      this.entries.set(id, {
        kind: 'versioned',
        versions: new Map(),
        unbuildable: new Set([version]),
      });
      return;
    }
    if (existingEntry.kind === 'versioned') {
      existingEntry.unbuildable.add(version);
    }
  }

  /**
   * Returns an action type (or the requested spec version for a versioned type), throws if unavailable.
   * When `version` is omitted, returns the registered entry (newest 1.y if loaded), unless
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
    const entry = this.entries.get(id);
    if (!this.has(id) || !entry) {
      if (version !== undefined && entry?.kind === 'versioned' && entry.unbuildable.has(version)) {
        throw new SpecVersionUnavailableError({
          reason: 'cannot_build',
          actionTypeId: id,
          specVersion: version,
        });
      }
      throw Boom.badRequest(
        i18n.translate('xpack.actions.actionTypeRegistry.get.missingActionTypeErrorMessage', {
          defaultMessage: 'Action type "{id}" is not registered.',
          values: { id },
        })
      );
    }

    if (entry.kind === 'plain') {
      return entry.actionType as ActionType<Config, Secrets, Params, ExecutorResultData>;
    }

    if (version !== undefined) {
      if (!isExactSpecVersion(version)) {
        throw new SpecVersionUnavailableError({
          reason: 'invalid_version',
          actionTypeId: id,
          specVersion: version,
        });
      }
      const matched = entry.versions.get(version);
      if (matched) {
        return matched as ActionType<Config, Secrets, Params, ExecutorResultData>;
      }
      throw new SpecVersionUnavailableError({
        reason: entry.unbuildable.has(version) ? 'cannot_build' : 'not_loaded',
        actionTypeId: id,
        specVersion: version,
      });
    }

    if (options?.requireMajorOne) {
      const latestV1 = findSpecVersion(entry.versions.keys(), DEFAULT_CONNECTOR_SPEC_VERSION);
      if (!latestV1) {
        throw new SpecVersionUnavailableError({
          reason: 'not_loaded',
          actionTypeId: id,
          specVersion: DEFAULT_CONNECTOR_SPEC_VERSION,
        });
      }
      return entry.versions.get(latestV1)! as ActionType<
        Config,
        Secrets,
        Params,
        ExecutorResultData
      >;
    }

    return this.getSummaryActionType(id)! as ActionType<
      Config,
      Secrets,
      Params,
      ExecutorResultData
    >;
  }

  private registerLicenseUsage(actionType: ActionType): void {
    // No need to notify usage on basic action types
    if (actionType.minimumLicenseRequired !== 'basic') {
      this.licensing.featureUsage.register(
        getActionTypeFeatureUsageName(actionType),
        actionType.minimumLicenseRequired
      );
    }
  }

  private registerTaskDefinition(actionType: ActionType, maxAttempts: number): void {
    if (actionType.executor && actionType.validate.params) {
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
    return Array.from(this.entries.keys())
      .flatMap((actionTypeId) => {
        const actionType = this.getSummaryActionType(actionTypeId);
        return actionType ? [[actionTypeId, actionType] as const] : [];
      })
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
    return Boolean(this.getSummaryActionType(actionTypeId)?.isDeprecated);
  }

  /**
   * Returns a requested spec version, or the default / legacy spec if omitted.
   */
  public getSpec(id: string, version?: string): ConnectorSpec | undefined {
    if (version !== undefined) {
      const entry = this.entries.get(id);
      return entry?.kind === 'versioned' ? entry.versions.get(version)?.spec : undefined;
    }

    return this.getSummaryActionType(id)?.spec;
  }

  /**
   * The spec served when no version is requested: the default version's spec when the catalog is
   * enabled and the type is versioned, otherwise the plain type's spec. Matches `getConnectorSpec`.
   */
  private getDefaultSpec(id: string): ConnectorSpec | undefined {
    const entry = this.entries.get(id);
    if (!entry) {
      return undefined;
    }
    if (entry.kind === 'plain') {
      return entry.actionType.spec;
    }
    if (!this.actionsConfigUtils.isCatalogEnabled()) {
      return undefined;
    }
    const version = findSpecVersion(entry.versions.keys(), DEFAULT_CONNECTOR_SPEC_VERSION);
    return version ? entry.versions.get(version)?.spec : undefined;
  }
}
