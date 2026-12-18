/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

// Supabase project refs are 20 lowercase letters, e.g. "abcdefghijklmnopqrst".
// Branch project refs share the format, so a branch's project_ref works too.
export const PROJECT_REF_PATTERN = /^[a-z]{20}$/;

// Edge Function slugs: letters, digits, "-" and "_".
export const FUNCTION_SLUG_PATTERN = /^[A-Za-z0-9_-]+$/;

// Postgres identifiers are at most 63 bytes (NAMEDATALEN - 1).
const POSTGRES_IDENTIFIER_MAX_BYTES = 63;

const projectId = () =>
  z
    .string()
    .max(20)
    .regex(PROJECT_REF_PATTERN, 'Must be a 20-character lowercase Supabase project ref')
    .describe(
      'The Supabase project ref: 20 lowercase letters, e.g. "abcdefghijklmnopqrst". It is the `ref` returned by listProjects and the subdomain of the project URL (https://<ref>.supabase.co).'
    );

const isoTimestamp = (which: 'start' | 'end') =>
  z
    .string()
    .max(40)
    .datetime({ offset: true })
    .optional()
    .describe(
      which === 'start'
        ? 'Start of the log window as an ISO 8601 timestamp with "Z" or an offset, e.g. "2026-12-01T08:00:00Z". Defaults to 24 hours before the end. Must be before timestampEnd and at most 24 hours before it.'
        : 'End of the log window as an ISO 8601 timestamp with "Z" or an offset, e.g. "2026-12-01T20:00:00Z". Defaults to now. Must be after timestampStart and at most 24 hours after it.'
    );

// =============================================================================
// Account
// =============================================================================

export const ListOrganizationsInputSchema = lazySchema(() => z.object({}));
export type ListOrganizationsInput = z.infer<typeof ListOrganizationsInputSchema>;

export const ListProjectsInputSchema = lazySchema(() => z.object({}));
export type ListProjectsInput = z.infer<typeof ListProjectsInputSchema>;

export const GetProjectInputSchema = lazySchema(() =>
  z.object({
    projectId: projectId(),
  })
);
export type GetProjectInput = z.infer<typeof GetProjectInputSchema>;

// =============================================================================
// Database
// =============================================================================

export const ListTablesInputSchema = lazySchema(() =>
  z.object({
    projectId: projectId(),
    schemas: z
      .array(
        z
          .string()
          .min(1)
          .max(POSTGRES_IDENTIFIER_MAX_BYTES)
          // list_tables binds schema names as query parameters, so names that need quoting in
          // SQL (e.g. tenant-eu) are passed as is; only the identifier length is limited.
          .refine(
            (name) => Buffer.byteLength(name, 'utf8') <= POSTGRES_IDENTIFIER_MAX_BYTES,
            `Must be at most ${POSTGRES_IDENTIFIER_MAX_BYTES} bytes, the Postgres identifier limit`
          )
      )
      .max(50)
      .optional()
      .describe(
        'Database schema names to include, as stored (without SQL quotes), e.g. ["public", "auth"]. Defaults to ["public"]. Pass [] to include every schema except the Postgres system schemas. At most 50 schemas.'
      ),
    verbose: z
      .boolean()
      .optional()
      .describe(
        "When true, also returns each table's columns, primary keys, and foreign key constraints. Defaults to false, which returns only table names, row estimates, and whether row level security (RLS) is enabled."
      ),
  })
);
export type ListTablesInput = z.infer<typeof ListTablesInputSchema>;

export const ListMigrationsInputSchema = lazySchema(() =>
  z.object({
    projectId: projectId(),
  })
);
export type ListMigrationsInput = z.infer<typeof ListMigrationsInputSchema>;

export const ExecuteSqlInputSchema = lazySchema(() =>
  z.object({
    projectId: projectId(),
    query: z
      .string()
      .min(1)
      .max(100000)
      .describe(
        'The Postgres SQL to run, e.g. "select count(*) from public.orders where created_at > now() - interval \'7 days\'". Prefer read-only SELECT statements; use listTables first to find table and column names. At most 100,000 characters.'
      ),
  })
);
export type ExecuteSqlInput = z.infer<typeof ExecuteSqlInputSchema>;

// =============================================================================
// Debugging
// =============================================================================

export const GetIssuesInputSchema = lazySchema(() =>
  z.object({
    projectId: projectId(),
    type: z
      .enum(['all', 'security', 'performance', 'health'])
      .optional()
      .describe(
        'Which checks to run: "security" (for example tables without row level security, exposed functions), "performance" (for example unindexed foreign keys, slow queries), "health" (project health checks), or "all". Defaults to "all".'
      ),
    severity: z
      .enum(['info', 'warning', 'critical'])
      .optional()
      .describe(
        'Minimum severity to return: "info" (everything), "warning", or "critical". Defaults to "info".'
      ),
  })
);
export type GetIssuesInput = z.infer<typeof GetIssuesInputSchema>;

export const QueryLogsInputSchema = lazySchema(() =>
  z.object({
    projectId: projectId(),
    sql: z
      .string()
      .min(1)
      .max(20000)
      .describe(
        "A read-only ClickHouse SQL query over the project's `logs` table. Filter by `source` (for example 'edge_logs', 'postgres_logs', 'auth_logs', 'function_edge_logs'; run `select distinct source from logs` to list them) and read nested fields with `log_attributes['<key>']`, e.g. \"select timestamp, event_message from logs where source = 'postgres_logs' order by timestamp desc limit 50\". At most 20,000 characters."
      ),
    timestampStart: isoTimestamp('start'),
    timestampEnd: isoTimestamp('end'),
  })
);
export type QueryLogsInput = z.infer<typeof QueryLogsInputSchema>;

// =============================================================================
// Edge Functions
// =============================================================================

export const ListEdgeFunctionsInputSchema = lazySchema(() =>
  z.object({
    projectId: projectId(),
  })
);
export type ListEdgeFunctionsInput = z.infer<typeof ListEdgeFunctionsInputSchema>;

export const GetEdgeFunctionInputSchema = lazySchema(() =>
  z.object({
    projectId: projectId(),
    functionSlug: z
      .string()
      .min(1)
      .max(100)
      .regex(FUNCTION_SLUG_PATTERN, 'Must be an Edge Function slug, e.g. "send-email"')
      .describe(
        'The Edge Function slug, e.g. "send-email". Use the `slug` returned by listEdgeFunctions.'
      ),
  })
);
export type GetEdgeFunctionInput = z.infer<typeof GetEdgeFunctionInputSchema>;

// =============================================================================
// Docs
// =============================================================================

export const SearchDocsInputSchema = lazySchema(() =>
  z.object({
    graphqlQuery: z
      .string()
      .min(1)
      .max(10000)
      .describe(
        'A GraphQL query against the Supabase docs search API, e.g. "{ searchDocs(query: \\"row level security\\", limit: 5) { nodes { title href content } } }". The `searchDocs` field takes a natural-language `query` and an optional `limit`. At most 10,000 characters.'
      ),
  })
);
export type SearchDocsInput = z.infer<typeof SearchDocsInputSchema>;

// =============================================================================
// MCP escape hatches
// =============================================================================

export const ListToolsInputSchema = lazySchema(() => z.object({}));
export type ListToolsInput = z.infer<typeof ListToolsInputSchema>;

export const CallToolInputSchema = lazySchema(() =>
  z.object({
    name: z
      .string()
      .min(1)
      .max(200)
      .describe(
        'Name of the Supabase MCP tool to call, e.g. "list_extensions". Use listTools first to discover the available tool names and their parameters.'
      ),
    arguments: z
      .record(z.string().max(200), z.unknown())
      .refine((value) => Object.keys(value).length <= 100, {
        message: 'Must contain at most 100 entries',
      })
      .optional()
      .describe(
        'Arguments for the tool as a key/value object, using the parameter names listTools reports (snake_case, e.g. { "project_id": "abcdefghijklmnopqrst" }).'
      ),
  })
);
export type CallToolInput = z.infer<typeof CallToolInputSchema>;
