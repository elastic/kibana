/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type DefaultProfileKind = 'builtin' | 'custom' | 'converted' | 'none';

export interface SearchBoostTelemetry {
  default_profiles: {
    indices: DefaultProfileKind;
    data_streams: DefaultProfileKind;
  };
  indices_rules: {
    count: number;
  };
  data_streams_rules: {
    count: number;
  };
}
