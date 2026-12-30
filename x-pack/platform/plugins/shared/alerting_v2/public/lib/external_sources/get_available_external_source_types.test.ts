/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EXTERNAL_SOURCE_TYPES } from '@kbn/alerting-v2-schemas';
import type {
  ExternalSourceTypeAvailability,
  ListExternalSourceTypesResponse,
} from '@kbn/alerting-v2-schemas';
import {
  getAvailableExternalSourceTypes,
  hasAvailableExternalSourceType,
} from './get_available_external_source_types';

const datadog = (
  available: boolean,
  checks: ExternalSourceTypeAvailability['checks'] = {
    connector_type_registered: true,
    enabled_in_config: true,
    enabled_in_license: true,
  }
): ExternalSourceTypeAvailability => ({
  type: 'datadog',
  connector_type_id: '.datadog',
  available,
  ...(checks.connector_type_registered ? { minimum_license_required: 'enterprise' } : {}),
  checks,
});

const response = (
  types: ExternalSourceTypeAvailability[],
  inboundEventsEnabled = true
): ListExternalSourceTypesResponse => ({
  inbound_events_enabled: inboundEventsEnabled,
  types,
});

describe('getAvailableExternalSourceTypes', () => {
  it('returns every client type until the availability response arrives', () => {
    expect(getAvailableExternalSourceTypes(undefined)).toEqual(EXTERNAL_SOURCE_TYPES);
  });

  it('returns a type the cluster can create', () => {
    expect(getAvailableExternalSourceTypes(response([datadog(true)]))).toEqual(['datadog']);
  });

  it('hides a type blocked by the license', () => {
    const types = response([
      datadog(false, {
        connector_type_registered: true,
        enabled_in_config: true,
        enabled_in_license: false,
      }),
    ]);

    expect(getAvailableExternalSourceTypes(types)).toEqual([]);
  });

  it('hides a type disabled in the Kibana configuration', () => {
    const types = response([
      datadog(false, {
        connector_type_registered: true,
        enabled_in_config: false,
        enabled_in_license: true,
      }),
    ]);

    expect(getAvailableExternalSourceTypes(types)).toEqual([]);
  });

  it('hides a type that is not registered on this deployment', () => {
    const types = response([
      datadog(false, {
        connector_type_registered: false,
        enabled_in_config: false,
        enabled_in_license: false,
      }),
    ]);

    expect(getAvailableExternalSourceTypes(types)).toEqual([]);
  });

  it('hides every type when inbound events are disabled', () => {
    const types = response([datadog(false)], false);

    expect(getAvailableExternalSourceTypes(types)).toEqual([]);
  });
});

describe('hasAvailableExternalSourceType', () => {
  it('allows create while availability is unknown', () => {
    expect(hasAvailableExternalSourceType(undefined)).toBe(true);
  });

  it('allows create when a type is available', () => {
    expect(hasAvailableExternalSourceType(response([datadog(true)]))).toBe(true);
  });

  it('blocks create when no type is available', () => {
    expect(hasAvailableExternalSourceType(response([datadog(false)], false))).toBe(false);
  });
});
