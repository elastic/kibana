/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * `not_loaded`: this node has not loaded the version (yet). A retry can succeed.
 * `cannot_build`: this node tried to build the version and failed. A retry cannot succeed.
 * `invalid_version`: the stored version string is not a valid "major.minor". A retry cannot succeed.
 *
 * `specVersion` of the error is the `major.minor` pin for `not_loaded` and `invalid_version`, and the
 * full `major.minor.patch` definition version that failed to build for `cannot_build`.
 */
export type SpecVersionUnavailableReason = 'not_loaded' | 'cannot_build' | 'invalid_version';

const getUnavailableMessage = (
  reason: SpecVersionUnavailableReason,
  actionTypeId: string,
  specVersion: string
): string => {
  if (reason === 'cannot_build') {
    return `Spec version "${specVersion}" of connector type "${actionTypeId}" could not be built on this node.`;
  }
  if (reason === 'invalid_version') {
    return `Spec version "${specVersion}" of connector type "${actionTypeId}" is not a valid "major.minor" version.`;
  }
  return `Spec version "${specVersion}" of connector type "${actionTypeId}" is not loaded on this node.`;
};

export class SpecVersionUnavailableError extends Error {
  public readonly reason: SpecVersionUnavailableReason;
  public readonly actionTypeId: string;
  public readonly specVersion: string;

  constructor({
    reason,
    actionTypeId,
    specVersion,
  }: {
    reason: SpecVersionUnavailableReason;
    actionTypeId: string;
    specVersion: string;
  }) {
    super(getUnavailableMessage(reason, actionTypeId, specVersion));
    this.name = 'SpecVersionUnavailableError';
    this.reason = reason;
    this.actionTypeId = actionTypeId;
    this.specVersion = specVersion;
  }
}
