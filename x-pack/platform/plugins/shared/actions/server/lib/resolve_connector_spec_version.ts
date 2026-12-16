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
import type { ActionType, ActionTypeRegistryContract } from '../types';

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
  versions: Iterable<string> | undefined,
  requestedVersion: string
): string | undefined => {
  const { major, minor } = parseSpecVersion(requestedVersion) ?? {};
  if (major === undefined || !versions) return undefined;

  let resolvedSpecVersion: string | undefined;
  let latestMinor: number | undefined;
  for (const version of versions) {
    if (minor !== undefined) {
      if (version === requestedVersion) {
        return version;
      }
      continue;
    }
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

export const resolveConnectorSpecVersion = ({
  actionTypeRegistry,
  actionTypeId,
  specVersion,
}: {
  actionTypeRegistry: Pick<ActionTypeRegistryContract, 'get' | 'getVersions'>;
  actionTypeId: string;
  specVersion?: string;
}): {
  resolvedSpecVersion: string | undefined;
  actionTypeForValidation: ActionType;
  selectedSpec?: ConnectorSpec;
} => {
  const registeredActionType = actionTypeRegistry.get(actionTypeId);
  const versions = actionTypeRegistry.getVersions(actionTypeId) ?? [];

  if (specVersion === undefined && versions.length === 0) {
    return { resolvedSpecVersion: undefined, actionTypeForValidation: registeredActionType };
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

  const resolvedSpecVersion = findSpecVersion(versions, requestedVersion);
  if (!resolvedSpecVersion) {
    throw createUnknownSpecVersionError(requestedVersion, actionTypeId);
  }

  const actionTypeForValidation = actionTypeRegistry.get(actionTypeId, resolvedSpecVersion);

  return {
    resolvedSpecVersion,
    actionTypeForValidation,
    selectedSpec: actionTypeForValidation.spec,
  };
};
