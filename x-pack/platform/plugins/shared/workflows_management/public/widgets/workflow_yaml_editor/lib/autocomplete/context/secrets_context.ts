/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseDocument } from 'yaml';
import { i18n } from '@kbn/i18n';
import type { SecretMetadata } from '@kbn/secrets';
import { getPathAtOffset } from '@kbn/workflows/common/utils/yaml';
import type { LineParseResult } from '@kbn/workflows-yaml';
import { isInSecretsInput, isVariableLineParseResult } from '@kbn/workflows-yaml';
import { z } from '@kbn/zod/v4';

/** Whether the cursor is in the `with` of a step that can use secrets, the only place they go. */
const isCursorWhereSecretsGo = ({
  yamlSource,
  offset,
}: {
  yamlSource: string;
  offset: number;
}): boolean => {
  // The store parses the text a moment after each change, too late for the completion that the
  // change triggers, such as the one after `{{`. So this reads the text as it is now.
  const document = parseDocument(yamlSource);
  return isInSecretsInput({ document, path: getPathAtOffset(document, offset) });
};

/** The `secrets` variable, so that completion suggests it and the name of each secret. */
const getSecretsContextSchema = (secrets: readonly SecretMetadata[]) =>
  z
    .object(
      Object.fromEntries(
        secrets.map(({ name, description }) => [
          name,
          description ? z.string().describe(description) : z.string(),
        ])
      )
    )
    .describe(
      i18n.translate('workflows.editor.secretsVariableDescription', {
        defaultMessage: 'The secrets of this space. A run reads the value of each secret it uses.',
      })
    );

/**
 * The `secrets` variable to add to the context of a completion, when the cursor writes a variable
 * where secrets go.
 */
export const getSecretsContextSchemaAtCursor = ({
  secrets,
  lineParseResult,
  yamlSource,
  offset,
}: {
  /** The secrets of the space, undefined while secrets are disabled or not loaded. */
  secrets: readonly SecretMetadata[] | undefined;
  lineParseResult: LineParseResult | null;
  yamlSource: string;
  offset: number;
}): z.ZodObject | undefined => {
  if (!secrets || !lineParseResult || !isVariableLineParseResult(lineParseResult)) {
    return undefined;
  }
  // Last, because it parses the whole YAML.
  if (!isCursorWhereSecretsGo({ yamlSource, offset })) {
    return undefined;
  }
  return getSecretsContextSchema(secrets);
};
