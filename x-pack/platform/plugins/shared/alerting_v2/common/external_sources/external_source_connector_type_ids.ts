/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExternalSourceType } from '@kbn/alerting-v2-schemas';
import { connectorsSpecs } from '@kbn/connector-specs';

/**
 * The connector type that receives the events of each external source type, taken from the
 * connector spec. A new external source type fails to compile until it has an entry here.
 */
export const EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS: Readonly<Record<ExternalSourceType, string>> = {
  datadog: connectorsSpecs.Datadog.metadata.id,
};
