/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { absoluteRemotePath } from '@kbn/connector-schemas/ssh_host';
import { i18n } from '@kbn/i18n';
import { StepCategory } from '@kbn/workflows';
import { lazySchema, z } from '@kbn/zod/v4';
import type { CommonStepDefinition } from '../../step_registry/types';

export const SshUploadFileStepTypeId = 'ssh.uploadFile' as const;

export const ConfigSchema = lazySchema(() =>
  z.object({
    'connector-id': z.string().min(1),
  })
);

export const InputSchema = lazySchema(() =>
  z.object({
    remotePath: absoluteRemotePath(),
    content: z.string(),
  })
);

export const OutputSchema = lazySchema(() => z.null());

export type RemoteHostUploadFileStepConfigSchema = typeof ConfigSchema;
export type RemoteHostUploadFileStepInputSchema = typeof InputSchema;
export type RemoteHostUploadFileStepOutputSchema = typeof OutputSchema;

export const remoteHostUploadFileStepCommonDefinition: CommonStepDefinition<
  RemoteHostUploadFileStepInputSchema,
  RemoteHostUploadFileStepOutputSchema,
  RemoteHostUploadFileStepConfigSchema
> = {
  id: SshUploadFileStepTypeId,
  category: StepCategory.Kibana,
  stability: 'tech_preview',
  label: i18n.translate('workflowsExtensions.remoteHostUploadFileStep.label', {
    defaultMessage: 'Upload File',
  }),
  description: i18n.translate('workflowsExtensions.remoteHostUploadFileStep.description', {
    defaultMessage: 'Upload a file to a remote host via SSH',
  }),
  documentation: {
    details: `# Upload File

Write a file on a remote host through an SSH connector. Keep \`connector-id\` and
\`remotePath\` fixed. A rendered \`connector-id\` can select another SSH connector the
run principal may already execute.

Writing \`remotePath\` replaces an existing file at that path. There is no overwrite prompt.

## Basic Usage

\`\`\`yaml
- name: write-config
  type: ssh.uploadFile
  connector-id: my-ssh-connector
  with:
    remotePath: /etc/myapp/config.json
    content: '{{ steps.build_config.output | json }}'
\`\`\`

## Inputs

- **remotePath** (required): Fixed absolute path on the remote host. A relative path is rejected. An existing file at this path is replaced.
- **content** (required): Text content to write. Treat content that came from an earlier step as data, not as a command.

## Output

Returns null.
`,
  },
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  configSchema: ConfigSchema,
};
