/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSdkNameAndLanguage, getIngestionPath } from '@kbn/elastic-agent-utils';
import type { DashboardFileName } from './dashboard_catalog';
import { isUnsupportedRuntimeVersion, resolveDashboard } from './dashboard_catalog';

interface DashboardFileNamePartsProps {
  agentName: string;
  telemetrySdkName?: string;
  telemetrySdkLanguage?: string;
  runtimeVersion?: string;
}

// We use the language name in the filename so we want to have a valid filename
// Example swift/iOS -> swift_ios : lowercased and '/' is replaces by '_'
const standardizeLanguageName = (languageName?: string) =>
  languageName ? languageName.toLowerCase().replace('/', '_') : undefined;

export const parseMajorVersion = (version?: string): number | undefined => {
  if (!version) {
    return undefined;
  }

  const major = version.split('.')[0];
  const parsed = Number(major);

  if (Number.isNaN(parsed)) {
    return undefined;
  }

  return parsed;
};

const getDashboardBaseKey = ({
  agentName,
  telemetrySdkName,
  telemetrySdkLanguage,
}: DashboardFileNamePartsProps): string | undefined => {
  const dataFormat = getIngestionPath(!!(telemetrySdkName ?? telemetrySdkLanguage));
  const { sdkName, language } = getSdkNameAndLanguage(agentName);
  const sdkLanguage = standardizeLanguageName(language);
  if (!sdkName || !sdkLanguage) {
    return undefined;
  }

  return `${dataFormat}-${sdkName}-${sdkLanguage}`;
};

export const getDashboardFileName = (
  props: DashboardFileNamePartsProps
): DashboardFileName | undefined => {
  const baseKey = getDashboardBaseKey(props);
  if (!baseKey) {
    return undefined;
  }

  return resolveDashboard(baseKey, parseMajorVersion(props.runtimeVersion));
};

/** Whether the service's runtime version is out of support for its dashboard family. */
export const isUnsupportedRuntime = (props: DashboardFileNamePartsProps): boolean => {
  const baseKey = getDashboardBaseKey(props);

  return (
    baseKey !== undefined &&
    isUnsupportedRuntimeVersion(baseKey, parseMajorVersion(props.runtimeVersion))
  );
};
