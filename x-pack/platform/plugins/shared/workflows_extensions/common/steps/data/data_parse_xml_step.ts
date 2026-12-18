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

export const DataParseXmlStepTypeId = 'data.parseXml' as const;

export const ConfigSchema = lazySchema(() =>
  z.object({
    source: z.unknown(),
  })
);

export const InputSchema = lazySchema(() =>
  z.object({
    format: z.enum(['xml', 'rss', 'atom', 'auto']).optional(),
  })
);

export const OutputSchema = lazySchema(() => z.unknown());

export type DataParseXmlStepConfigSchema = typeof ConfigSchema;
export type DataParseXmlStepInputSchema = typeof InputSchema;
export type DataParseXmlStepOutputSchema = typeof OutputSchema;

export const dataParseXmlStepCommonDefinition: CommonStepDefinition<
  DataParseXmlStepInputSchema,
  DataParseXmlStepOutputSchema,
  DataParseXmlStepConfigSchema
> = {
  id: DataParseXmlStepTypeId,
  category: StepCategory.Data,
  label: i18n.translate('workflowsExtensions.dataParseXmlStep.label', {
    defaultMessage: 'Parse XML',
  }),
  description: i18n.translate('workflowsExtensions.dataParseXmlStep.description', {
    defaultMessage: 'Parse an XML, RSS, or Atom string into a structured object',
  }),
  documentation: {
    details: `# Parse XML

Parse an XML string into a structured object, or an RSS or Atom feed into normalized items.

## Basic Usage

\`\`\`yaml
- name: parse-feed
  type: data.parseXml
  source: "\${{ steps.fetch_feed.output.data }}"
  with:
    format: auto
\`\`\`

## Configuration

- **source** (required): The XML string to parse. Can be a template expression.
- **format** (optional): \`xml\` (default), \`rss\`, \`atom\`, or \`auto\` to detect RSS or Atom.

## Output

With \`xml\`, the root element is keyed by its name. Child elements are always arrays, attributes are under \`@\`, and the text of an element with attributes or children is under \`#text\`. Prefixed names such as \`atom:link\` and \`xmlns\` attributes are kept as written.

\`\`\`yaml
# <alert id="1"><host>web-1</host></alert>
alert:
  "@": { id: "1" }
  host: ["web-1"]
\`\`\`

With \`rss\`, \`atom\`, or \`auto\`, the output is:

\`\`\`yaml
format: rss # or atom
feed: { title, link, description }
items:
  - { title, link, description, published_at, guid, categories, raw }
\`\`\`

\`published_at\` is an ISO 8601 string when the date can be parsed, and \`raw\` is the item in the \`xml\` shape. Missing fields are \`null\`.

## Security and Limits

- DTDs and external entities are never resolved.
- Inputs larger than 1 MB, deeper than 100 levels, or with more than 100,000 elements are rejected.
- Malformed XML returns an error with the line and column.
`,
  },
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  configSchema: ConfigSchema,
};
