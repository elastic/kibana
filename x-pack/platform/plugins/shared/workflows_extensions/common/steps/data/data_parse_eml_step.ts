/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { StepCategory } from '@kbn/workflows';
import { lazySchema, z } from '@kbn/zod/v4';
import type { CommonStepDefinition } from '../../step_registry/types';

export const DataParseEmlStepTypeId = 'data.parseEml' as const;

export const ConfigSchema = lazySchema(() =>
  z.object({
    source: z.unknown(),
  })
);

export const InputSchema = lazySchema(() =>
  z.object({
    encoding: z.enum(['text', 'base64']).optional(),
  })
);

export const OutputSchema = lazySchema(() => {
  const mailbox = z.object({ name: z.string(), address: z.string() });
  return z.object({
    from: mailbox.nullable(),
    reply_to: z.array(mailbox),
    to: z.array(mailbox),
    cc: z.array(mailbox),
    bcc: z.array(mailbox),
    subject: z.string().nullable(),
    date: z.string().nullable(),
    message_id: z.string().nullable(),
    headers: z.record(z.string(), z.array(z.string())),
    text: z.string().nullable(),
    html: z.string().nullable(),
    attachments: z.array(
      z.object({
        filename: z.string().nullable(),
        content_type: z.string(),
        size: z.number(),
        content: z.string(),
      })
    ),
  });
});

export type DataParseEmlStepConfigSchema = typeof ConfigSchema;
export type DataParseEmlStepInputSchema = typeof InputSchema;
export type DataParseEmlStepOutputSchema = typeof OutputSchema;

export const dataParseEmlStepCommonDefinition: CommonStepDefinition<
  DataParseEmlStepInputSchema,
  DataParseEmlStepOutputSchema,
  DataParseEmlStepConfigSchema
> = {
  id: DataParseEmlStepTypeId,
  category: StepCategory.Data,
  label: i18n.translate('workflowsExtensions.dataParseEmlStep.label', {
    defaultMessage: 'Parse EML',
  }),
  description: i18n.translate('workflowsExtensions.dataParseEmlStep.description', {
    defaultMessage: 'Parse an EML email into its addresses, headers, body, and attachments',
  }),
  documentation: {
    details: `# Parse EML

Parse a raw email (EML, RFC 5322) into a structured object.

## Basic Usage

\`\`\`yaml
- name: parse_report
  type: data.parseEml
  source: "\${{ steps.get_message.output.eml }}"
\`\`\`

An email attached to another email is returned as an attachment. Parse it with a second step:

\`\`\`yaml
- name: parse_original
  type: data.parseEml
  source: "\${{ steps.parse_report.output.attachments[0].content }}"
  with:
    encoding: base64
\`\`\`

## Configuration

- **source** (required): The email to parse. Can be a template expression.
- **encoding** (optional): \`text\` (default) or \`base64\`. Prefer \`base64\` for files, since it keeps the original bytes.

## Output

\`\`\`yaml
from: { name, address }
reply_to: [{ name, address }] # also to, cc, and bcc
subject: Invoice overdue
date: "2026-01-20T08:00:00.000Z"
message_id: <id@example.com>
headers:
  received: ["from mx1 ...", "from mx2 ..."]
  authentication-results: ["spf=fail ..."]
text: Plain text body
html: <p>HTML body</p>
attachments:
  - { filename, content_type, size, content }
\`\`\`

- \`headers\` is keyed by lowercase name. Values are always arrays, in message order and as sent.
- \`date\` is an ISO 8601 string when the date can be parsed.
- \`content\` is base64 and \`size\` is in bytes.
- Missing fields are \`null\`, and missing lists are empty.

## Security and Limits

- The email is untrusted. HTML and file names are returned as sent, and remote content is never fetched.
- Inputs larger than 10 MB, nested deeper than 100 levels, or with more than 1,000 parts are rejected.
- Base64 makes attachments about a third larger in the output. For large ones, raise \`max-step-size\` on the step.
`,
  },
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  configSchema: ConfigSchema,
};
