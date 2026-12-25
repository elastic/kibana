/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const COMMON_HEADERS = {
  'kbn-xsrf': 'some-xsrf-token',
  'x-elastic-internal-origin': 'kibana',
  'Content-Type': 'application/json;charset=UTF-8',
} as const;

/** UI capabilities registered by `foo_plugin`. */
export interface FooCapabilities {
  create: boolean;
  edit: boolean;
  delete: boolean;
  show: boolean;
}

export interface RolesCapabilities {
  view: boolean;
  save: boolean;
}

/** The slice of the `POST /api/core/capabilities` response these suites assert on. */
export interface UiCapabilitiesResponse {
  navLinks: Record<string, boolean>;
  catalogue: Record<string, boolean>;
  foo: FooCapabilities;
  roles: RolesCapabilities;
}

/** The slice of the `GET /api/features` response these suites use. */
export interface Feature {
  id: string;
  app: string[];
  catalogue?: string[];
  /** `null` for features no Kibana privilege grants access to. */
  privileges: {
    read?: { disabled?: boolean; app?: string[]; catalogue?: string[] };
  } | null;
}
