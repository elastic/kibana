/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEcsField } from '../components/table_field_name_cell';

export const CUSTOM_FIELD_NAME = 'custom';

// Alert schema fields that aren't ECS all live in the Kibana-owned namespace.
const ALERT_SCHEMA_PREFIX = 'kibana.';

/**
 * Returns the field name for ECS and alert schema fields, and custom for any other field.
 */
export const getTelemetryFieldName = (fieldName: string): string =>
  fieldName.startsWith(ALERT_SCHEMA_PREFIX) || getEcsField(fieldName)?.type !== undefined
    ? fieldName
    : CUSTOM_FIELD_NAME;
