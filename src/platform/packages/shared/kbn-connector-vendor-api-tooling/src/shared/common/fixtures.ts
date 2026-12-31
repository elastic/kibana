/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { join } from 'path';
import { lazySchema, z } from '@kbn/zod/v4';
import type { ResponseFixture } from '../../emulator/engine/stored_responses';
import { FIXTURES } from './vendor_api_files';
import { readOptional } from '../../utils/read_optional';

/** What fixtures and recordings store of a request; each adds its path parameters. */
export const storedRequestSchema = lazySchema(() =>
  z
    .object({
      query: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
      headers: z.record(z.string(), z.string()).optional(),
      body: z.unknown().optional(),
    })
    .strict()
);

const requestMatcherSchema = lazySchema(() =>
  storedRequestSchema.extend({ path: z.record(z.string(), z.string()).optional() })
);

const storedResponseFields = {
  status: z.number().int(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.unknown().optional(),
};

/** A response as fixtures and recordings store it. */
export const storedResponseSchema = lazySchema(() => z.object(storedResponseFields).strict());

const overrideFields = {
  source: z.string().optional(),
  method: z.string(),
  path: z.string(),
  /** Answers only the requests with these values; without it, every other request. */
  when: requestMatcherSchema.optional(),
};

const responseOverrideSchema = z.union(
  [
    z.object({ ...overrideFields, ...storedResponseFields }).strict(),
    z
      .object({
        ...overrideFields,
        /** Served in turn, the last one repeating, for handlers that poll until a job finishes. */
        responses: z.array(storedResponseSchema).min(1),
      })
      .strict(),
  ],
  {
    error:
      'A response override is { source?, method, path, when?, status, headers?, body? }, or has responses, a non-empty list of { status, headers?, body? }, in place of status, headers and body',
  }
);

const pathOperationSchema = lazySchema(() =>
  z.object({ source: z.string().optional(), method: z.string(), path: z.string() }).strict()
);

/** An operation: GraphQL, MCP and JSON-RPC ones by name, OpenAPI ones by method and path template. */
export const operationRefSchema = lazySchema(() =>
  z.union([
    pathOperationSchema,
    z.object({ source: z.string().optional(), name: z.string() }).strict(),
  ])
);

const optOutOperationsSchema = lazySchema(() => z.array(pathOperationSchema).min(1));

const scopedOptOutSchema = lazySchema(() =>
  z
    .object({
      reason: z.string().min(1),
      /** The operations the check doesn't apply to; it still runs for the action's others. */
      operations: optOutOperationsSchema,
    })
    .strict()
);

const scopedErrorsOptOutSchema = lazySchema(() =>
  z
    .object({
      reason: z.string().min(1),
      /** The operations the check doesn't apply to; without them, every operation. */
      operations: optOutOperationsSchema.optional(),
      /** The error statuses the action answers with a result; without them, every status. */
      statuses: z.array(z.number().int().min(400).max(599)).min(1).optional(),
    })
    .strict()
    .refine(({ operations, statuses }) => operations !== undefined || statuses !== undefined, {
      message:
        'An errors opt-out names its operations, its statuses or both; a reason alone is a string',
    })
);

const actionFixtureSchema = lazySchema(() =>
  z
    .object({
      /**
       * Merged into each generated input. A list generates the inputs once per entry, for schemas
       * whose cross-field rules no single override satisfies in every input.
       */
      input: z
        .union([
          z.record(z.string(), z.unknown()),
          z.array(z.record(z.string(), z.unknown())).min(1),
        ])
        .optional(),
      /** Merged into the connector config, e.g. to set an optional setting the action needs. */
      config: z.record(z.string(), z.unknown()).optional(),
      /**
       * Operations a `read` scoped action may call with a method other than `GET`, `HEAD` or
       * `OPTIONS`, because they only query, e.g. a search sent as `POST`. A GraphQL root field or
       * MCP tool is one too, as the emulator can't tell it is read-only.
       */
      queries: z.array(operationRefSchema).optional(),
      /** Served by the emulator for this action's runs, in place of sampled responses. */
      responses: z.array(responseOverrideSchema).optional(),
      /**
       * Opts the action out of a response check, each with the reason its handler behaves
       * differently on purpose, e.g. an action that deliberately returns only the first page. For
       * `pagination` and `errors`, `{ reason, operations }` opts out only the operations it names,
       * and for `errors`, `statuses` only those statuses, e.g. a 409 an idempotent create answers.
       */
      responseChecks: z
        .object({
          boundary: z.string().min(1).optional(),
          pagination: z.union([z.string().min(1), scopedOptOutSchema]).optional(),
          errors: z.union([z.string().min(1), scopedErrorsOptOutSchema]).optional(),
        })
        .strict()
        .optional(),
      /**
       * Inputs that are deliberately looser than the vendor field they feed, so the strictness
       * check leaves them alone. Reviewers read the reason.
       */
      looseInputs: z
        .object({
          reason: z.string().min(1),
          /** Dotted paths in the action's input, e.g. `scrapeOptions.waitFor`. */
          inputs: z.array(z.string().min(1)).min(1),
        })
        .strict()
        .optional(),
    })
    .strict()
);

/** `vendor_api/fixtures.json`: per-action inputs, config, query operations and response overrides. */
export const vendorApiFixturesSchema = z.record(z.string(), actionFixtureSchema);

/** A list of response overrides on its own, as `node scripts/connector_emulate --fixtures` reads. */
export const responseOverridesSchema = z.array(responseOverrideSchema);

export type ActionFixture = z.infer<typeof actionFixtureSchema>;
export type QueryOperation = z.infer<typeof operationRefSchema>;
export type ResponseOverride = z.infer<typeof responseOverrideSchema>;
export type VendorApiFixtures = z.infer<typeof vendorApiFixturesSchema>;

const toStoredResponse = ({ status, headers, body }: z.infer<typeof storedResponseSchema>) => ({
  status,
  ...(headers === undefined ? {} : { headers }),
  body,
});

export const toResponseFixtures = (
  responses: readonly ResponseOverride[] = []
): ResponseFixture[] =>
  responses.map((override) => {
    const { source, method, path, when } = override;
    const base = {
      operation: { method, path, ...(source === undefined ? {} : { source }) },
      ...(when === undefined ? {} : { when }),
    };
    return 'responses' in override
      ? { ...base, responses: override.responses.map(toStoredResponse) }
      : { ...base, response: toStoredResponse(override) };
  });

/** The `fixtures.json` in a connector's `vendor_api` folder, or none when it has no such file. */
export const readFixtures = async (directory: string): Promise<VendorApiFixtures> => {
  const text = await readOptional(join(directory, FIXTURES));
  return text ? vendorApiFixturesSchema.parse(JSON.parse(text)) : {};
};
