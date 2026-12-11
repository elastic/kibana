/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ConfigSchema, DownloadFileParamsSchema, UploadFileParamsSchema } from './v1';

describe('SSH connector config', () => {
  const hostKey = 'AAAAC3NzaC1lZDI1NTE5AAAAIAkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJ';

  it('requires a real host key unless verification is skipped', () => {
    expect(
      ConfigSchema.safeParse({ host: 'example.com', hostKey, skipHostKeyVerification: false })
        .success
    ).toBe(true);
    expect(
      ConfigSchema.safeParse({ host: 'example.com', skipHostKeyVerification: true }).success
    ).toBe(true);
    expect(ConfigSchema.safeParse({ host: 'example.com' }).success).toBe(false);
    expect(ConfigSchema.safeParse({ host: 'example.com', hostKey: 'not-a-key' }).success).toBe(
      false
    );
  });
});

describe('SSH remote path', () => {
  it('accepts an absolute path', () => {
    expect(DownloadFileParamsSchema.safeParse({ remotePath: '/var/log/app.log' }).success).toBe(
      true
    );
    expect(
      UploadFileParamsSchema.safeParse({
        remotePath: '/etc/myapp/config.json',
        content: 'YQ==',
        encoding: 'base64',
      }).success
    ).toBe(true);
  });

  it('rejects content that is not base64', () => {
    expect(
      UploadFileParamsSchema.safeParse({
        remotePath: '/etc/myapp/config.json',
        content: 'a',
        encoding: 'base64',
      }).success
    ).toBe(false);
  });

  it('rejects a relative path', () => {
    for (const remotePath of ['app.log', '../etc/passwd', './config.json', '~/secrets']) {
      expect(DownloadFileParamsSchema.safeParse({ remotePath }).success).toBe(false);
      expect(
        UploadFileParamsSchema.safeParse({
          remotePath,
          content: 'YQ==',
          encoding: 'base64',
        }).success
      ).toBe(false);
    }
  });
});
