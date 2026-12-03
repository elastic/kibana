/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { lazySchema, z } from '@kbn/zod/v4';

/**
 * Spoke schema for a dual connector's platform `{namespace}.any` event.
 * Specs do not declare this. The hub appends it.
 */
export const anyEventSchema = lazySchema(() =>
  z.object({
    body: z.unknown().describe(
      i18n.translate('connectorTopics.anyEvent.bodyDescription', {
        defaultMessage:
          'Raw request body delivered to the connector. Vendor fields are not guaranteed.',
      })
    ),
  })
);
