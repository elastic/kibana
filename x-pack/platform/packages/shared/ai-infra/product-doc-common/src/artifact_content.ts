/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const contentFileRegexp = /^content\/content-[0-9]+\.ndjson$/;
const encryptedContentFileRegexp = /^content\/content-[0-9]+\.ndjson\.enc$/;

export const isArtifactContentFilePath = (path: string): boolean => {
  return contentFileRegexp.test(path);
};

/**
 * Encrypted content files (gzipped, then AES-256-ECB) are used by Security Labs artifacts so
 * that antivirus software does not flag the malware research they contain.
 */
export const isEncryptedArtifactContentFilePath = (path: string): boolean => {
  return encryptedContentFileRegexp.test(path);
};
