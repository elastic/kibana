/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z, ZodType } from '@kbn/zod/v4';
import { getMeta } from '@kbn/connector-specs/src/lib';

import type { ActionsConfigurationUtilities } from '../../actions_config';

interface AllowedHostsField {
  key: string;
  sensitive: boolean;
}

export const getAllowedHostsFieldsFromShape = (shape: z.ZodRawShape): AllowedHostsField[] => {
  const fields: AllowedHostsField[] = [];
  for (const [key, fieldSchema] of Object.entries(shape)) {
    const meta = getMeta(fieldSchema as ZodType);
    if (meta?.validate?.allowedHosts === true) {
      fields.push({ key, sensitive: meta.sensitive === true });
    }
  }
  return fields;
};

export const validateAllowedHostsFields = (
  record: Record<string, unknown>,
  fields: readonly AllowedHostsField[],
  configurationUtilities: ActionsConfigurationUtilities
): void => {
  for (const { key, sensitive } of fields) {
    const value = record[key];
    if (typeof value === 'string') {
      // The error contains the URL that is checked. Only the host matters for the check, so the
      // path of a sensitive URL, which can be a secret, is left out.
      configurationUtilities.ensureUriAllowed(sensitive ? new URL(value).origin : value);
    }
  }
};
