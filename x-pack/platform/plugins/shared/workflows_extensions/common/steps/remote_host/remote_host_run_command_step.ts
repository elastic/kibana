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

export const SshRunStepTypeId = 'ssh.run' as const;

const REMOTE_HOST_COMMAND_TEMPLATE_MAX_CHARS = 1024 * 32; // 32 KB

export const ConfigSchema = lazySchema(() =>
  z.object({
    'connector-id': z.string().min(1),
  })
);

export const InputSchema = lazySchema(() =>
  z.object({
    command: z.string().max(REMOTE_HOST_COMMAND_TEMPLATE_MAX_CHARS),
    env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string()).optional(),
    cwd: absoluteRemotePath().optional(),
  })
);

export const OutputSchema = lazySchema(() => z.unknown());

export type RemoteHostRunCommandStepConfigSchema = typeof ConfigSchema;
export type RemoteHostRunCommandStepInputSchema = typeof InputSchema;
export type RemoteHostRunCommandStepOutputSchema = typeof OutputSchema;

export const remoteHostRunCommandStepCommonDefinition: CommonStepDefinition<
  RemoteHostRunCommandStepInputSchema,
  RemoteHostRunCommandStepOutputSchema,
  RemoteHostRunCommandStepConfigSchema
> = {
  id: SshRunStepTypeId,
  category: StepCategory.Kibana,
  stability: 'tech_preview',
  label: i18n.translate('workflowsExtensions.remoteHostRunCommandStep.label', {
    defaultMessage: 'Run Command',
  }),
  description: i18n.translate('workflowsExtensions.remoteHostRunCommandStep.description', {
    defaultMessage: 'Execute a shell command on a remote host via SSH and return its output',
  }),
  documentation: {
    details: `# Run Command

Run a fixed shell command on a remote host through an SSH connector. Keep \`command\`,
\`connector-id\`, and any path fixed in the workflow. Pass dynamic values through fixed
\`env\` names, and validate each value in the script before use.

\`command\` is not rendered. A \`{{ }}\` in the command is sent to the host as text.
A rendered \`connector-id\` can select another SSH connector the run principal may already execute.
A rendered path can still name another file or directory. A script can still \`eval\` a variable.

Write the step result to the file at \`$STEP_OUTPUT\` (string or JSON). That file
becomes the step output. Standard output and stderr are captured to logs.

## Basic Usage

\`\`\`yaml
- name: disk-free
  type: ssh.run
  connector-id: my-ssh-connector
  with:
    cwd: /var/lib/myapp
    command: |
      AVAILABLE=$(df -BG /var/lib/myapp | awk 'NR==2 { print $4 }')
      printf '%s' "$AVAILABLE" > "$STEP_OUTPUT"
\`\`\`

## Dynamic values

\`\`\`yaml
- name: lookup-host
  type: ssh.run
  connector-id: my-ssh-connector
  with:
    env:
      HOST_NAME: '{{ inputs.host_name }}'
    command: |
      case "$HOST_NAME" in
        ''|*[!A-Za-z0-9.-]*) echo "invalid host name" >&2; exit 1 ;;
      esac
      getent hosts "$HOST_NAME" > "$STEP_OUTPUT"
\`\`\`

## Inputs

- **command** (required): Shell command to execute on the remote host. This field is not rendered.
- **env** (optional): Key-value map of environment variables exported before \`command\` runs. Keys must be valid shell identifiers. Use these for dynamic values.
- **cwd** (optional): Absolute working directory for \`command\`. A relative path is rejected.

## Output

Returns the contents of the file at \`$STEP_OUTPUT\`. If the value is valid JSON it is
parsed into an object; otherwise it is returned as a string. Returns \`null\` when
the file is empty.

\`$STEP_OUTPUT\`, stdout, and stderr are untrusted, including when the command is fixed.
Kibana stores and shows them as JSON text. A later step, app, or model has to treat
them as data and validate them before they choose a connector, a path, or a command.
`,
  },
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  configSchema: ConfigSchema,
};
