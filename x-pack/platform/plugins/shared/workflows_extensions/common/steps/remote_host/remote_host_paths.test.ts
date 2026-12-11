/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { remoteHostDownloadFileStepCommonDefinition } from './remote_host_download_file_step';
import { remoteHostRunCommandStepCommonDefinition } from './remote_host_run_command_step';
import { remoteHostUploadFileStepCommonDefinition } from './remote_host_upload_file_step';

describe('SSH step paths', () => {
  it('accepts an absolute path', () => {
    expect(
      remoteHostRunCommandStepCommonDefinition.inputSchema.safeParse({
        command: 'true',
        cwd: '/var/lib/myapp',
      }).success
    ).toBe(true);
    expect(
      remoteHostUploadFileStepCommonDefinition.inputSchema.safeParse({
        remotePath: '/etc/myapp/config.json',
        content: '{}',
      }).success
    ).toBe(true);
    expect(
      remoteHostDownloadFileStepCommonDefinition.inputSchema.safeParse({
        remotePath: '/var/log/myapp/app.log',
      }).success
    ).toBe(true);
  });

  it('rejects a relative path', () => {
    expect(
      remoteHostRunCommandStepCommonDefinition.inputSchema.safeParse({
        command: 'true',
        cwd: 'myapp',
      }).success
    ).toBe(false);
    expect(
      remoteHostUploadFileStepCommonDefinition.inputSchema.safeParse({
        remotePath: 'config.json',
        content: '{}',
      }).success
    ).toBe(false);
    expect(
      remoteHostDownloadFileStepCommonDefinition.inputSchema.safeParse({
        remotePath: '../app.log',
      }).success
    ).toBe(false);
  });

  it('allows ssh.run without a working directory', () => {
    expect(
      remoteHostRunCommandStepCommonDefinition.inputSchema.safeParse({ command: 'true' }).success
    ).toBe(true);
  });
});
