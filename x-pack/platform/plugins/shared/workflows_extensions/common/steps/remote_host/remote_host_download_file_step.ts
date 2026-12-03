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

export const SshDownloadFileStepTypeId = 'ssh.downloadFile' as const;

export const ConfigSchema = lazySchema(() =>
  z.object({
    'connector-id': z.string().min(1),
  })
);

export const InputSchema = lazySchema(() =>
  z.object({
    remotePath: absoluteRemotePath(),
  })
);

export const OutputSchema = lazySchema(() =>
  z.object({
    content: z.string(),
  })
);

export type RemoteHostDownloadFileStepConfigSchema = typeof ConfigSchema;
export type RemoteHostDownloadFileStepInputSchema = typeof InputSchema;
export type RemoteHostDownloadFileStepOutputSchema = typeof OutputSchema;

export const remoteHostDownloadFileStepCommonDefinition: CommonStepDefinition<
  RemoteHostDownloadFileStepInputSchema,
  RemoteHostDownloadFileStepOutputSchema,
  RemoteHostDownloadFileStepConfigSchema
> = {
  id: SshDownloadFileStepTypeId,
  category: StepCategory.Kibana,
  stability: 'tech_preview',
  label: i18n.translate('workflowsExtensions.remoteHostDownloadFileStep.label', {
    defaultMessage: 'Download File',
  }),
  description: i18n.translate('workflowsExtensions.remoteHostDownloadFileStep.description', {
    defaultMessage: 'Download a file from a remote host via SSH',
  }),
  documentation: {
    details: `# Download File

Read a file from a remote host through an SSH connector. Keep \`connector-id\` and
\`remotePath\` fixed. A rendered \`connector-id\` can select another SSH connector the
run principal may already execute.

## Basic Usage

\`\`\`yaml
- name: fetch-log
  type: ssh.downloadFile
  connector-id: my-ssh-connector
  with:
    remotePath: /var/log/myapp/app.log
\`\`\`

## Inputs

- **remotePath** (required): Fixed absolute path on the remote host of the file to download. A relative path is rejected.

The file must fit in this step's \`max-step-size\` (default 10mb). Larger files fail before the content is returned.

## Output

Returns an object with:

- **content**: Text content of the downloaded file.

\`content\` is untrusted. Kibana stores and shows it as JSON text. A later step, app,
or model has to treat it as data and validate it before using it as a command, a path,
or a connector id.
`,
  },
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  configSchema: ConfigSchema,
};
