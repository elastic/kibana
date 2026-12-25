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

export interface ParsedSpecVersion {
  major: number;
  minor?: number;
  patch?: number;
}

/**
 * Parses a spec version: an exact semver version ("1.3.0"), or a selector for the latest version of
 * a major ("1") or of a minor ("1.3"). Prerelease and build suffixes are not accepted.
 */
export const parseSpecVersion = (value: string): ParsedSpecVersion | undefined => {
  if (value.length > CONNECTOR_SPEC_VERSION_MAX_LENGTH) return undefined;

  const parts = value.split('.');
  if (parts.length > 3 || !parts.every(isValidVersionSegment)) return undefined;

  const [major, minor, patch] = parts.map(Number);
  if (major < 1) return undefined;

  return { major, minor, patch };
};

export const isExactSpecVersion = (value: string): boolean =>
  parseSpecVersion(value)?.patch !== undefined;

/** Orders exact spec versions by major, then minor, then patch. Invalid versions sort first. */
export const compareSpecVersions = (left: string, right: string): number => {
  const { major: lMajor = 0, minor: lMinor = 0, patch: lPatch = 0 } = parseSpecVersion(left) ?? {};
  const { major: rMajor = 0, minor: rMinor = 0, patch: rPatch = 0 } = parseSpecVersion(right) ?? {};
  return lMajor - rMajor || lMinor - rMinor || lPatch - rPatch;
};

/** The highest exact version among `versions`, or undefined when none is exact. */
export const findHighestSpecVersion = (versions: Iterable<string>): string | undefined => {
  let highest: string | undefined;
  for (const version of versions) {
    if (!isExactSpecVersion(version)) continue;
    if (highest === undefined || compareSpecVersions(version, highest) > 0) {
      highest = version;
    }
  }
  return highest;
};

/**
 * The registered version a selector resolves to: an exact version ("1.3.0") when registered, or the
 * latest registered version of a major ("1") or of a minor ("1.3"). Undefined when the selector is
 * invalid or matches nothing.
 */
export const findSpecVersion = (
  specs: Map<string, ConnectorSpec> | undefined,
  requestedVersion: string
): string | undefined => {
  const requested = parseSpecVersion(requestedVersion);
  if (requested === undefined) return undefined;
  if (requested.patch !== undefined) {
    return specs?.has(requestedVersion) ? requestedVersion : undefined;
  }

  const matching = [...(specs?.keys() ?? [])].filter((version) => {
    const candidate = parseSpecVersion(version);
    return (
      candidate?.patch !== undefined &&
      candidate.major === requested.major &&
      (requested.minor === undefined || candidate.minor === requested.minor)
    );
  });
  return findHighestSpecVersion(matching);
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
          'Invalid spec_version "{version}". Use a major version such as "1", a minor version such as "1.3", or an exact version such as "1.3.0".',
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
