/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { parsePinnedHostKey } from '../host_key';

const BASE64_CONTENT =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4})$/;

export const ConfigSchema = lazySchema(() =>
  z
    .object({
      host: z.string().min(1).max(253),
      authType: z.enum(['privateKey', 'password']).default('privateKey'),
      skipHostKeyVerification: z.boolean().default(false),
      // The server public key. Required at connect time unless verification is skipped.
      hostKey: z.string().max(4096).optional(),
    })
    .strict()
    .superRefine((config, ctx) => {
      if (config.skipHostKeyVerification) {
        return;
      }
      if (!parsePinnedHostKey(config.hostKey)) {
        ctx.addIssue({
          code: 'custom',
          path: ['hostKey'],
          message: 'A pinned SSH public host key is required unless verification is skipped',
        });
      }
    })
);

export const SecretsSchema = lazySchema(() =>
  z
    .object({
      username: z.string().min(1).max(256),
      sshPrivateKey: z.string().max(65536).nullable().default(null),
      password: z.string().max(1024).nullable().default(null),
    })
    .strict()
);

export const VerifiedSshIdentitySchema = lazySchema(() =>
  z.object({
    username: z.string().min(1).max(256),
    hostname: z.string().min(1).max(253),
    port: z.number().int().min(1).max(65535),
    hostKey: z.string().min(1).max(4096),
  })
);

const expectIdentity = lazySchema(() => VerifiedSshIdentitySchema.optional());

const REMOTE_PATH_MAX_LENGTH = 4096;

export const absoluteRemotePath = () =>
  z.string().min(1).max(REMOTE_PATH_MAX_LENGTH).regex(/^\//, {
    message: 'Path must be absolute',
  });

export const ExecParamsSchema = lazySchema(() =>
  z.object({
    script: z.string().min(1).max(1048576),
    expectIdentity,
  })
);

export const DownloadFileParamsSchema = lazySchema(() =>
  z.object({
    remotePath: absoluteRemotePath(),
    maxBytes: z
      .number()
      .int()
      .positive()
      .max(1024 * 1024 * 1024)
      .optional(),
    expectIdentity,
  })
);

export const UploadFileParamsSchema = lazySchema(() =>
  z.object({
    remotePath: absoluteRemotePath(),
    content: z.string().min(1).max(104857600).regex(BASE64_CONTENT, {
      message: 'Content must be base64',
    }),
    encoding: z.literal('base64'),
    expectIdentity,
  })
);

export const DescribeIdentityParamsSchema = lazySchema(() => z.object({}));
