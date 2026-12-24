/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { SecurityServiceStart } from '@kbn/core-security-server';
import { getApiKeyOwnerProfileUid } from '../api_key_owner';
import type { FileUploaderCandidate } from './is_file_uploader';

const RUN_AS_HEADER = 'es-security-runas-user';

/** The current user, identified the way Files identifies the uploader of a file. */
export const getFileUploaderCandidate = async ({
  request,
  security,
  esClient,
}: {
  request: KibanaRequest;
  security: SecurityServiceStart;
  /** Scoped to the request. */
  esClient: ElasticsearchClient;
}): Promise<FileUploaderCandidate | null> => {
  const user = security.authc.getCurrentUser(request);
  if (!user) {
    return null;
  }

  const { username, profile_uid: profileUid } = user;
  if (profileUid !== undefined) {
    return { username, profile_uid: profileUid };
  }

  // Only a caller that is the key itself speaks for the key's owner. Anonymous access can sign in
  // with a key too, and with run-as the key belongs to the proxy, not to the user.
  const principal = security.authc.getPrincipal(request);
  if (
    principal?.type !== 'api_key' ||
    principal.variant !== 'stack' ||
    request.headers[RUN_AS_HEADER] !== undefined
  ) {
    return { username };
  }

  // An API key has no profile of its own, but Files stores the profile of an interactive upload.
  return {
    username,
    profile_uid: await getApiKeyOwnerProfileUid({ apiKeyId: principal.apiKeyId, esClient }),
  };
};
