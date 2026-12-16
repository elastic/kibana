/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { alertFieldMap, legacyAlertFieldMap } from '@kbn/alerts-as-data-utils';
import { alertsFieldMap, rulesFieldMap } from '../../../../common/field_maps';
import { getEcsField } from '../components/table_field_name_cell';

export const CUSTOM_FIELD_NAME = 'custom';

const ALERT_FIELD_MAPS: ReadonlyArray<Readonly<Record<string, unknown>>> = [
  alertFieldMap,
  legacyAlertFieldMap,
  alertsFieldMap,
  rulesFieldMap,
];

const isAlertSchemaField = (fieldName: string): boolean =>
  ALERT_FIELD_MAPS.some((fieldMap) => Object.hasOwn(fieldMap, fieldName));

/**
 * Returns the field name for ECS and alert schema fields, and custom for any other field.
 */
export const getTelemetryFieldName = (fieldName: string): string =>
  isAlertSchemaField(fieldName) || getEcsField(fieldName)?.type !== undefined
    ? fieldName
    : CUSTOM_FIELD_NAME;
