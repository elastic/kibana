/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

interface LicenseInfo {
  name: string;
  isSignatureSpecific?: boolean;
  paramsWithLicense?: string[];
}

/** The license details written into the generated docs, read by `@kbn/language-documentation`. */
export interface MultipleLicenseInfo {
  licenses: LicenseInfo[];
  hasMultipleLicenses: boolean;
}

interface LicensedSignature {
  license?: string;
  params?: ReadonlyArray<{ type?: string }>;
}

interface LicensedFunction {
  license?: string;
  signatures: readonly LicensedSignature[];
}

/** Groups the parameter types of the signatures by the license they require. */
export const aggregateLicensesFromSignatures = (
  signatures: readonly LicensedSignature[]
): Map<string, Set<string>> => {
  const licensesMap = new Map<string, Set<string>>();

  for (const { license, params } of signatures) {
    if (!license) {
      continue;
    }
    const paramTypes = licensesMap.get(license) ?? new Set<string>();
    licensesMap.set(license, paramTypes);
    params?.forEach(({ type }) => {
      if (type) {
        paramTypes.add(type);
      }
    });
  }

  return licensesMap;
};

/** A top-level license takes precedence over the licenses of the signatures. */
export const getLicenseInfoForFunctions = ({
  license,
  signatures,
}: LicensedFunction): MultipleLicenseInfo | undefined => {
  if (license) {
    return {
      licenses: [
        { name: license.toLowerCase(), isSignatureSpecific: false, paramsWithLicense: [] },
      ],
      hasMultipleLicenses: false,
    };
  }

  const licensesMap = aggregateLicensesFromSignatures(signatures);
  if (licensesMap.size === 0) {
    return undefined;
  }

  const licenses = Array.from(licensesMap.entries()).map(([name, paramsSet]) => {
    const paramsWithLicense = Array.from(paramsSet);
    return {
      name: name.toLowerCase(),
      isSignatureSpecific: paramsWithLicense.length > 0,
      paramsWithLicense,
    };
  });

  return { licenses, hasMultipleLicenses: licenses.length > 1 };
};

export const getLicenseInfoForCommand = (
  license: string | undefined
): MultipleLicenseInfo | undefined =>
  license ? { licenses: [{ name: license.toLowerCase() }], hasMultipleLicenses: false } : undefined;
