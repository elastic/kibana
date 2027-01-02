/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getLocation } from './get_location';
import { PLUGIN_ID } from '../../../common';
import type { ObservabilityOnboardingLocatorParams } from '@kbn/deeplinks-observability';

describe('getLocation', () => {
  it('should return the correct location with source and query', () => {
    const params: ObservabilityOnboardingLocatorParams = {
      source: 'customLogs',
      category: 'host',
    };

    const result = getLocation(params);

    expect(result).toEqual({
      app: PLUGIN_ID,
      path: '/customLogs?category=host',
      state: {},
    });
  });

  it('should return the correct location with only source', () => {
    const params: ObservabilityOnboardingLocatorParams = {
      source: 'auto-detect',
    };

    const result = getLocation(params);

    expect(result).toEqual({
      app: PLUGIN_ID,
      path: '/auto-detect',
      state: {},
    });
  });

  it('should return the correct location with only query', () => {
    const params: ObservabilityOnboardingLocatorParams = {
      source: undefined,
      category: 'application',
    };

    const result = getLocation(params);

    expect(result).toEqual({
      app: PLUGIN_ID,
      path: '/?category=application',
      state: {},
    });
  });

  it('should return the correct location with neither source nor query', () => {
    const params: ObservabilityOnboardingLocatorParams = {
      source: undefined,
      query: undefined,
    };

    const result = getLocation(params);

    expect(result).toEqual({
      app: PLUGIN_ID,
      path: '/',
      state: {},
    });
  });

  it('should link to the Endpoints tab without selecting an endpoint', () => {
    const result = getLocation({ source: 'endpoints' });

    expect(result).toEqual({
      app: PLUGIN_ID,
      path: '/endpoints',
      state: {},
    });
  });

  it('should link to the Endpoints tab with a selected endpoint', () => {
    const result = getLocation({ source: 'endpoints', endpoint: 'elasticsearch' });

    expect(result).toEqual({
      app: PLUGIN_ID,
      path: '/endpoints?endpoint=elasticsearch',
      state: {},
    });
  });

  it('should ignore an endpoint outside the Endpoints tab', () => {
    const result = getLocation({ endpoint: 'opentelemetry' });

    expect(result).toEqual({
      app: PLUGIN_ID,
      path: '/',
      state: {},
    });
  });
});
