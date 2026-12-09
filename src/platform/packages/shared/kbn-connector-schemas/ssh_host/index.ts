/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { CONNECTOR_ID, CONNECTOR_NAME, AUTH_TYPE, SUB_ACTION } from './constants';
export type { AuthType } from './constants';

export { HOST_KEY_MAX_LENGTH, parsePinnedHostKey, pinnedHostKeyType } from './host_key';

export {
  ConfigSchema,
  SecretsSchema,
  ExecParamsSchema,
  DownloadFileParamsSchema,
  UploadFileParamsSchema,
  VerifiedSshIdentitySchema,
  DescribeIdentityParamsSchema,
  absoluteRemotePath,
} from './schemas/latest';

export type {
  Config,
  Secrets,
  ExecParams,
  DownloadFileParams,
  UploadFileParams,
  VerifiedSshIdentity,
  DescribeIdentityParams,
} from './types/latest';
