/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)/;

/** Returns a version one minor (or one major, for an `x.0` release) behind the given Kibana version. */
export const getPreviousMinorVersion = (version: string): string => {
  const match = VERSION_PATTERN.exec(version);
  if (!match) {
    throw new Error(`Unexpected Kibana version: ${version}`);
  }
  const [major, minor, patch] = match.slice(1).map(Number);
  return minor === 0 ? `${major - 1}.0.${patch}` : `${major}.${minor - 1}.${patch}`;
};
