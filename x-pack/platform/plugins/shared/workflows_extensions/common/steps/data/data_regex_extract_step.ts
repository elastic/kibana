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

export const DataRegexExtractStepTypeId = 'data.regexExtract' as const;

export const ConfigSchema = lazySchema(() =>
  z.object({
    source: z
      .unknown()
      .meta({ workflowForm: { language: 'plaintext', preferData: true, advanced: false } }),
    errorIfNoMatch: z.boolean().optional().default(false),
  })
);

const fieldRecordSchema = () => z.record(z.string(), z.unknown());

export const InputSchema = lazySchema(() =>
  z.object({
    pattern: z.string().max(10000, 'Pattern exceeds maximum allowed length of 10,000 characters'),
    fields: z.record(z.string(), z.string()),
    flags: z.string().optional(),
    all: z.boolean().optional(),
  })
);

export const OutputSchema = lazySchema(() =>
  z.union([
    fieldRecordSchema(),
    z.array(z.union([fieldRecordSchema(), z.array(fieldRecordSchema()), z.null()])),
    z.null(),
  ])
);

export type DataRegexExtractStepConfigSchema = typeof ConfigSchema;
export type DataRegexExtractStepInputSchema = typeof InputSchema;
export type DataRegexExtractStepOutputSchema = typeof OutputSchema;

export const dataRegexExtractStepCommonDefinition: CommonStepDefinition<
  DataRegexExtractStepInputSchema,
  DataRegexExtractStepOutputSchema,
  DataRegexExtractStepConfigSchema
> = {
  id: DataRegexExtractStepTypeId,
  category: StepCategory.Data,
  label: i18n.translate('workflowsExtensions.dataRegexExtractStep.label', {
    defaultMessage: 'Extract with Regex',
  }),
  description: i18n.translate('workflowsExtensions.dataRegexExtractStep.description', {
    defaultMessage: 'Extract fields from text using regular expression capture groups',
  }),
  documentation: {
    details: i18n.translate('workflowsExtensions.dataRegexExtractStep.documentation.details', {
      defaultMessage: `The {stepType} step extracts structured data from text using regular expression capture groups. It supports both named groups and numbered groups, and can process single strings or arrays. By default it returns the first match in each string. Set all to true to return every match.

**Security Note**: Complex regex patterns can cause performance issues (ReDoS - Regular Expression Denial of Service). The step enforces a maximum input length of 100KB per string. Avoid patterns with nested quantifiers like (a+)+, (a*)+, or (a|a)* which can cause catastrophic backtracking and hang the server.`,
      values: { stepType: DataRegexExtractStepTypeId },
    }),
    examples: [
      `## Extract using named capture groups
\`\`\`yaml
- name: parse-log-line
  type: ${DataRegexExtractStepTypeId}
  source: "\${{ steps.fetch_logs.output.message }}"
  with:
    pattern: "^(?<timestamp>\\\\d{4}-\\\\d{2}-\\\\d{2}) (?<level>\\\\w+) (?<msg>.*)$"
    fields:
      timestamp: "timestamp"
      level: "level"
      msg: "msg"

# Output: { timestamp: "2024-01-15", level: "ERROR", msg: "Connection failed" }
\`\`\``,

      `## Extract using numbered capture groups
\`\`\`yaml
- name: parse-version
  type: ${DataRegexExtractStepTypeId}
  source: "\${{ steps.get_version.output }}"
  with:
    pattern: "(\\\\d+)\\\\.(\\\\d+)\\\\.(\\\\d+)"
    fields:
      major: "$1"
      minor: "$2"
      patch: "$3"

# Input: "v1.2.3"
# Output: { major: "1", minor: "2", patch: "3" }
\`\`\``,

      `## Process array of strings
\`\`\`yaml
- name: parse-multiple-logs
  type: ${DataRegexExtractStepTypeId}
  source: "\${{ steps.fetch_logs.output }}"
  with:
    pattern: "\\\\[(?<level>\\\\w+)\\\\] (?<message>.*)"
    fields:
      level: "level"
      message: "message"

# Input: ["[INFO] Started", "[ERROR] Failed"]
# Output: [{ level: "INFO", message: "Started" }, { level: "ERROR", message: "Failed" }]
\`\`\``,

      `## Handle no match with error
\`\`\`yaml
- name: parse-strict
  type: ${DataRegexExtractStepTypeId}
  source: "\${{ steps.input.output }}"
  errorIfNoMatch: true
  with:
    pattern: "ID: (\\\\d+)"
    fields:
      id: "$1"

# If pattern doesn't match, step returns an error
\`\`\``,

      `## Return every match in a string
\`\`\`yaml
- name: parse-all-ids
  type: ${DataRegexExtractStepTypeId}
  source: "\${{ steps.input.output }}"
  with:
    pattern: "ID: (\\\\d+)"
    fields:
      id: "$1"
    all: true

# Input: "ID: 10 ID: 20"
# Output: [{ id: "10" }, { id: "20" }]
\`\`\``,

      `## Case-insensitive extraction
\`\`\`yaml
- name: parse-flexible
  type: ${DataRegexExtractStepTypeId}
  source: "\${{ steps.input.output }}"
  with:
    pattern: "error: (.*)"
    fields:
      error: "$1"
    flags: "i"

# Matches "Error:", "ERROR:", "error:", etc.
\`\`\``,
    ],
  },
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  configSchema: ConfigSchema,
};
