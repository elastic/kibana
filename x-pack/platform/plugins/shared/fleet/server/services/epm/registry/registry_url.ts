/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { appContextService } from '../..';
import { RegistryResponseError } from '../../../errors';

// from https://github.com/elastic/package-registry#docker (maybe from OpenAPI one day)
// Package storage V2 URL
const PACKAGE_STORAGE_REGISTRY_URL = 'https://epr.elastic.co';

export const getRegistryUrl = (): string => {
  const customUrl = appContextService.getConfig()?.registryUrl;

  if (customUrl) {
    return customUrl;
  }

  return PACKAGE_STORAGE_REGISTRY_URL;
};

/** Returns the URL of a file of the registry, from its path relative to the registry URL. */
export const getRegistryFileUrl = (filePath: string): string => {
  const registryUrl = getRegistryUrl();
  const invalidPathError = new RegistryResponseError(
    `Invalid package registry file path: ${filePath}`
  );

  if (!filePath.startsWith('/')) {
    throw invalidPathError;
  }

  let url: URL;
  try {
    url = new URL(`${registryUrl}${filePath}`);
  } catch (e) {
    throw invalidPathError;
  }

  if (url.origin !== new URL(registryUrl).origin) {
    throw invalidPathError;
  }

  return url.toString();
};
