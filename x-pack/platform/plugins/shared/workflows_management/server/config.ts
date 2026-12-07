/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';
import type { PluginConfigDescriptor } from '@kbn/core/server';

const PAGES_LIMIT_MIN = 1;
const PAGES_PER_WINDOW_MAX = 10_000;
const PAGES_IN_FLIGHT_MAX = 100;

const pagesWindowSchema = (defaultValue: string) =>
  schema.duration({
    defaultValue,
    validate: (value) => {
      if (value.asSeconds() < 1 || value.asHours() > 1) {
        return 'must be between 1s and 1h';
      }
    },
  });

/**
 * Per-process limit on form submits for each page. Only a submit whose secret matches counts.
 * Kibana sees the proxy, not the visitor, so there is no per-address limit: on Cloud one address
 * is shared by every visitor.
 */
const pagesRateLimitSchema = schema.object({
  enabled: schema.boolean({ defaultValue: true }),
  submissions: schema.object({
    limit: schema.number({ defaultValue: 60, min: PAGES_LIMIT_MIN, max: PAGES_PER_WINDOW_MAX }),
    window: pagesWindowSchema('1m'),
  }),
});

/** Per-process cap on page requests in flight, for the process and for each page. */
const pagesAdmissionSchema = schema.object(
  {
    enabled: schema.boolean({ defaultValue: true }),
    maxInFlight: schema.number({
      defaultValue: 50,
      min: PAGES_LIMIT_MIN,
      max: PAGES_IN_FLIGHT_MAX,
    }),
    maxInFlightPerPage: schema.number({
      defaultValue: 10,
      min: PAGES_LIMIT_MIN,
      max: PAGES_IN_FLIGHT_MAX,
    }),
  },
  {
    validate: ({ maxInFlight, maxInFlightPerPage }) => {
      if (maxInFlightPerPage > maxInFlight) {
        return '[maxInFlightPerPage] must be less than or equal to [maxInFlight]';
      }
    },
  }
);

const librarySchema = schema.object(
  {
    /**
     * URL prefix the HTTP source mode fetches the catalog from. When unset,
     * the runtime falls back to {@link WORKFLOWS_LIBRARY_DEFAULT_REGISTRY_URL}.
     * Mutually exclusive with `bundlePath`.
     */
    registryUrl: schema.maybe(schema.string({ minLength: 1 })),
    /**
     * Filesystem path to a local catalog bundle (air-gapped deployments). When
     * set, the runtime reads the catalog from disk instead of fetching it over
     * HTTP. The bundle mirrors the CDN `/v1` tree, so this is a local
     * equivalent of `registryUrl`; it may point at that root or at a parent
     * containing a single `v1/` directory. Mutually exclusive with `registryUrl`.
     * Absolute paths are recommended; relative paths are accepted and resolved
     * relative to the Kibana process's current working directory.
     */
    bundlePath: schema.maybe(schema.string({ minLength: 1 })),
    /** Interval between background catalog refreshes (HTTP source mode). */
    ttlMs: schema.number({
      defaultValue: 10 * 60 * 1000,
      min: 10 * 1000,
    }),
  },
  {
    validate: (value) => {
      if (value.registryUrl !== undefined && value.bundlePath !== undefined) {
        return '`workflowsManagement.library.registryUrl` and `workflowsManagement.library.bundlePath` cannot both be set.';
      }
    },
  }
);

const configSchema = schema.object({
  enabled: schema.boolean({ defaultValue: true }),
  logging: schema.object({
    console: schema.boolean({ defaultValue: false }),
  }),
  /**
   * Whether the plugin is available in the current offering pricing model.
   * This is used to turn off workflows management server features via config in specific serverless tiers,
   * without completely disabling the plugin.
   */
  available: schema.boolean({ defaultValue: true }),
  /**
  /**
   * External HITL resume (API-key public routes + channel notifications).
   * Disable via `workflowsManagement.hitlExternalResume.enabled` and
   * `workflowsExecutionEngine.hitlExternalResume.enabled` in `kibana.yml`.
   */
  hitlExternalResume: schema.object({
    enabled: schema.boolean({ defaultValue: true }),
  }),
  /**
   * Workflow Template library — fetches the curated catalog and exposes it at
   * `/internal/workflows/library/*`. Server-only infrastructure settings; the
   * tech-preview enable/disable toggle is the `workflowsManagement:library:enabled`
   * global uiSetting (so browser components can read it without depending on
   * this plugin).
   */
  library: librarySchema,
  /**
   * Workflow pages: the `page` trigger and the hosted form. Off by default while the feature
   * is in development. Enable with `workflowsManagement.pages.enabled: true` in `kibana.yml`.
   */
  pages: schema.object({
    enabled: schema.boolean({ defaultValue: false }),
    rateLimit: pagesRateLimitSchema,
    admission: pagesAdmissionSchema,
  }),
  /**
   * Run as Owner and Initiator, set next to the workflow's access control. Off by default while
   * the feature is in development. It gates choosing a mode and storing owner keys, never how an
   * existing workflow runs. Enable with `workflowsManagement.runAsModes.enabled: true`.
   */
  runAsModes: schema.object({
    enabled: schema.boolean({ defaultValue: false }),
  }),
  /**
   * Workflow import (`POST /api/workflows`, which also serves the import conflict check).
   */
  import: schema.object({
    /**
     * Maximum request body size, in bytes, accepted when importing workflows. When unset the
     * global `server.maxPayload` applies (1 MB by default). It caps the serialized request body,
     * not the size of the uploaded file. Set it to import larger archives in one go.
     */
    maxPayloadBytes: schema.maybe(schema.number({ min: 1024, max: 100 * 1024 * 1024 })),
  }),
});

export type WorkflowsManagementConfig = TypeOf<typeof configSchema>;

export const config: PluginConfigDescriptor<WorkflowsManagementConfig> = {
  schema: configSchema,
  // The editor builds the YAML schema in the browser, so it needs the pages switch. The import
  // flyout needs the payload limit to explain a rejected import. The access settings show Run as
  // only with runAsModes.
  exposeToBrowser: { pages: { enabled: true }, import: true, runAsModes: true },
};
