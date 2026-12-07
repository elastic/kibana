/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import semver from 'semver';
import { parse } from 'yaml';

/** The package manifest, at the root of the package. */
export const PACKAGE_MANIFEST_PATH = 'manifest.yml';

/** Drops a build suffix such as -SNAPSHOT, as Fleet does before it asks EPR. */
export const toPackageKibanaVersion = (kibanaVersion: string): string =>
  kibanaVersion.split('-')[0];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readKibanaVersionRange = (manifestYaml: string): unknown => {
  const manifest: unknown = parse(manifestYaml);
  if (!isRecord(manifest) || !isRecord(manifest.conditions)) {
    return undefined;
  }
  const { kibana } = manifest.conditions;
  return isRecord(kibana) ? kibana.version : undefined;
};

/**
 * Checks the Kibana version against the package's `conditions.kibana.version` range. EPR already
 * filters on it; this checks it again in the signed package, and refuses a package without a range.
 */
export const assertSupportsKibanaVersion = ({
  manifestYaml,
  kibanaVersion,
  packageLabel,
}: {
  manifestYaml: string;
  kibanaVersion: string;
  packageLabel: string;
}): void => {
  const range = readKibanaVersionRange(manifestYaml);
  if (typeof range !== 'string' || semver.validRange(range) === null) {
    throw new Error(
      `${packageLabel} has no valid Kibana version range in conditions.kibana.version, got ${JSON.stringify(range)}`
    );
  }
  if (!semver.satisfies(toPackageKibanaVersion(kibanaVersion), range)) {
    throw new Error(`${packageLabel} supports Kibana ${range}, not ${kibanaVersion}`);
  }
};
