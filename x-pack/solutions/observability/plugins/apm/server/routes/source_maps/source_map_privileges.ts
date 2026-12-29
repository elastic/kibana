/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { ALL_SPACES_ID } from '@kbn/core-spaces-common';
import type { SecurityPluginStart } from '@kbn/security-plugin/server';

interface Options {
  authz: SecurityPluginStart['authz'] | undefined;
  request: KibanaRequest;
}

const hasPrivileges = async ({
  authz,
  request,
  spaceId,
  write = false,
}: Options & { spaceId: string; write?: boolean }): Promise<boolean> => {
  // Without RBAC, routes do not enforce Kibana privileges either.
  if (!authz || !authz.mode.useRbacForRequest(request)) {
    return true;
  }
  const privileges = {
    kibana: (write ? ['apm', 'apm_write'] : ['apm']).map((operation) =>
      authz.actions.api.get(operation)
    ),
  };
  const checkPrivileges = authz.checkPrivilegesWithRequest(request);
  const { hasAllRequested } =
    spaceId === ALL_SPACES_ID
      ? await checkPrivileges.globally(privileges)
      : await checkPrivileges.atSpace(spaceId, privileges);
  return hasAllRequested;
};

/**
 * Source maps that belong to all spaces are listed only for users who can read source maps in all spaces.
 */
export const canListAllSpacesSourceMaps = (options: Options): Promise<boolean> =>
  hasPrivileges({ ...options, spaceId: ALL_SPACES_ID });

/**
 * A source map is deleted from its own space, or with write privileges in all spaces when it belongs to all spaces.
 */
export const canDeleteSourceMap = async ({
  sourceMapSpaceId,
  ...options
}: Options & { sourceMapSpaceId: string | undefined }): Promise<boolean> =>
  sourceMapSpaceId === options.request.spaceId ||
  (sourceMapSpaceId === ALL_SPACES_ID &&
    (await hasPrivileges({ ...options, spaceId: ALL_SPACES_ID, write: true })));

/**
 * A source map of another space, or of all spaces, is replaced only with write privileges there.
 */
export const canReplaceSourceMap = async ({
  sourceMapSpaceId,
  ...options
}: Options & { sourceMapSpaceId: string | undefined }): Promise<boolean> =>
  sourceMapSpaceId === undefined ||
  sourceMapSpaceId === options.request.spaceId ||
  hasPrivileges({ ...options, spaceId: sourceMapSpaceId, write: true });
