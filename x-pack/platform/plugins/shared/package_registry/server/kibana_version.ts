/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import semver from 'semver';

/** Drops a build suffix such as -SNAPSHOT, as Fleet does before it asks EPR. */
export const toPackageKibanaVersion = (kibanaVersion: string): string =>
  kibanaVersion.split('-')[0];

/**
 * Checks the Kibana version against the range a package declares. A registry may already filter
 * on it; this checks it again in the verified package, and refuses a package without a range.
 */
export const assertSupportsKibanaVersion = ({
  range,
  kibanaVersion,
  packageLabel,
}: {
  range: unknown;
  kibanaVersion: string;
  packageLabel: string;
}): void => {
  if (typeof range !== 'string' || semver.validRange(range) === null) {
    throw new Error(
      `${packageLabel} has no valid Kibana version range in conditions.kibana.version, got ${JSON.stringify(range)}`
    );
  }
  if (!semver.satisfies(toPackageKibanaVersion(kibanaVersion), range)) {
    throw new Error(`${packageLabel} supports Kibana ${range}, not ${kibanaVersion}`);
  }
};
