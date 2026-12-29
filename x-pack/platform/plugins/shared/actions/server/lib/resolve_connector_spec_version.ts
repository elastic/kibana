/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { i18n } from '@kbn/i18n';
import type { ConnectorSpec } from '@kbn/connector-specs';
import { CONNECTOR_SPEC_VERSION_MAX_LENGTH } from '../../common';
import type { ActionsConfigurationUtilities } from '../actions_config';
import type { ActionType } from '../types';
import { generateConfigSchema } from './single_file_connectors/generate_config_schema';
import { generateSecretsSchema } from './single_file_connectors/generate_secrets_schema';

/** Major version selector used when a request does not specify one. */
export const DEFAULT_CONNECTOR_SPEC_VERSION = '1';

const isValidVersionSegment = (part?: string): boolean => {
  const value = Number(part);
  return Number.isSafeInteger(value) && value >= 0 && String(value) === part;
};

export const createUnknownSpecVersionError = (version: string, actionTypeId: string): Boom.Boom =>
  Boom.badRequest(
    i18n.translate('xpack.actions.serverSideErrors.unknownSpecVersionErrorMessage', {
      defaultMessage: 'Unknown spec_version "{version}" for connector type "{actionTypeId}".',
      values: { version, actionTypeId },
    })
  );

export const parseSpecVersion = (value: string): { major: number; minor?: number } | undefined => {
  if (value.length > CONNECTOR_SPEC_VERSION_MAX_LENGTH) return undefined;

  const [majorPart, minorPart, ...rest] = value.split('.');
  if (rest.length > 0 || !isValidVersionSegment(majorPart) || Number(majorPart) < 1) {
    return undefined;
  }

  // A missing minor ("1") is a major selector; a present but invalid one ("1.", "1.x") is not.
  if (minorPart === undefined) return { major: Number(majorPart) };
  if (!isValidVersionSegment(minorPart)) return undefined;

  return { major: Number(majorPart), minor: Number(minorPart) };
};

/**
 * The registered version a selector resolves to: an exact version ("1.3") when registered, or the
 * latest registered minor of a major ("1"). Undefined when the selector is invalid or matches nothing.
 */
export const findSpecVersion = (
  specs: Map<string, ConnectorSpec> | undefined,
  requestedVersion: string
): string | undefined => {
  const { major, minor } = parseSpecVersion(requestedVersion) ?? {};
  if (major === undefined) return undefined;
  if (minor !== undefined) return specs?.has(requestedVersion) ? requestedVersion : undefined;

  let resolvedSpecVersion: string | undefined;
  let latestMinor: number | undefined;
  for (const version of specs?.keys() ?? []) {
    const candidate = parseSpecVersion(version);
    if (candidate?.minor === undefined || candidate.major !== major) {
      continue;
    }
    if (latestMinor === undefined || candidate.minor > latestMinor) {
      resolvedSpecVersion = version;
      latestMinor = candidate.minor;
    }
  }
  return resolvedSpecVersion;
};

export const isExactSpecVersion = (value: string): boolean =>
  parseSpecVersion(value)?.minor !== undefined;

export interface DefinitionVersion {
  major: number;
  minor: number;
  patch: number;
}

/** Parses a catalog definition version such as "1.5.1". Undefined for anything else, including "1.5". */
export const parseDefinitionVersion = (value: string): DefinitionVersion | undefined => {
  if (value.length > CONNECTOR_SPEC_VERSION_MAX_LENGTH) return undefined;

  const parts = value.split('.');
  if (parts.length !== 3 || !parts.every(isValidVersionSegment)) return undefined;

  const [major, minor, patch] = parts.map(Number);
  if (major < 1) return undefined;

  return { major, minor, patch };
};

export const isDefinitionVersion = (value: string): boolean =>
  parseDefinitionVersion(value) !== undefined;

/** The pin of a definition version: "1.5.1" gives "1.5". */
export const toSpecVersionPin = (definitionVersion: string): string | undefined => {
  const parsed = parseDefinitionVersion(definitionVersion);
  return parsed ? `${parsed.major}.${parsed.minor}` : undefined;
};

/** Orders 2 definition versions by major, minor, then patch. */
export const compareDefinitionVersions = (left: string, right: string): number => {
  const leftVersion = parseDefinitionVersion(left);
  const rightVersion = parseDefinitionVersion(right);
  if (!leftVersion || !rightVersion) return left.localeCompare(right);

  return (
    leftVersion.major - rightVersion.major ||
    leftVersion.minor - rightVersion.minor ||
    leftVersion.patch - rightVersion.patch
  );
};

export const resolveConnectorSpecVersion = ({
  actionType,
  specVersion,
  configurationUtilities,
}: {
  actionType: ActionType;
  specVersion?: string;
  configurationUtilities: ActionsConfigurationUtilities;
}): {
  resolvedSpecVersion: string | undefined;
  actionTypeForValidation: ActionType;
  selectedSpec?: ConnectorSpec;
} => {
  const { id: actionTypeId } = actionType;
  const { specs } = actionType;

  if (specVersion === undefined && specs === undefined) {
    return { resolvedSpecVersion: undefined, actionTypeForValidation: actionType };
  }

  const requestedVersion = specVersion ?? DEFAULT_CONNECTOR_SPEC_VERSION;
  const { major } = parseSpecVersion(requestedVersion) ?? {};

  if (major === undefined) {
    throw Boom.badRequest(
      i18n.translate('xpack.actions.serverSideErrors.invalidSpecVersionErrorMessage', {
        defaultMessage:
          'Invalid spec_version "{version}". Use a major version such as "1" or an exact version such as "1.3".',
        values: { version: requestedVersion },
      })
    );
  }

  const resolvedSpecVersion = findSpecVersion(specs, requestedVersion);

  const selectedSpec = resolvedSpecVersion ? specs?.get(resolvedSpecVersion) : undefined;
  if (!selectedSpec) {
    throw createUnknownSpecVersionError(requestedVersion, actionTypeId);
  }

  const actionTypeForValidation = {
    ...actionType,
    validate: {
      ...actionType.validate,
      config: generateConfigSchema(selectedSpec.schema, Object.keys(selectedSpec.actions ?? {})),
      secrets: generateSecretsSchema(selectedSpec.auth, configurationUtilities),
    },
  };

  return { resolvedSpecVersion, actionTypeForValidation, selectedSpec };
};
