/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { toStableJson } from './stable_json';

/** Markdown API references with an `llms.txt` index, by the template their pages follow. */
export const markdownSourceFormatSchema = z.enum(['databricks-markdown', 'brave-markdown']);

export const isMarkdownFormat = (
  format: string | undefined
): format is z.infer<typeof markdownSourceFormatSchema> =>
  markdownSourceFormatSchema.safeParse(format).success;

/**
 * API references published as one static HTML page, by the vendor whose page it is: rendered by
 * Aglio (`threatq-html`), raml2html (`otx-html`) or Slate (`abuseipdb-html`), or written by hand
 * (`duo-html`, `servicenow-markdown`); Tenable Security Center's (`tenable-sc-html`) and Qualys's
 * (`qualys-reference-html`) are a page per operation, fetched from the `pages` the source lists.
 */
export const htmlSourceFormatSchema = lazySchema(() =>
  z.enum([
    'threatq-html',
    'otx-html',
    'abuseipdb-html',
    'duo-html',
    'servicenow-markdown',
    'tenable-sc-html',
    'qualys-reference-html',
  ])
);

export const isHtmlFormat = (
  format: string | undefined
): format is z.infer<typeof htmlSourceFormatSchema> =>
  htmlSourceFormatSchema.safeParse(format).success;

/** HTML references with a page per operation, which the source's `pages` name. */
export const isMultiPageHtmlFormat = (
  format: string | undefined
): format is 'tenable-sc-html' | 'qualys-reference-html' =>
  format === 'tenable-sc-html' || format === 'qualys-reference-html';

/**
 * JSON-RPC API references published as HTML, a page per method, converted to OpenRPC: Zabbix's
 * (`zabbix-html`) and Bitdefender GravityZone's (`bitdefender-html`).
 */
const JSON_RPC_REFERENCE_FORMATS = ['zabbix-html', 'bitdefender-html'] as const;

export const jsonRpcReferenceFormatSchema = lazySchema(() => z.enum(JSON_RPC_REFERENCE_FORMATS));

export const isJsonRpcReferenceFormat = (
  format: string | undefined
): format is z.infer<typeof jsonRpcReferenceFormatSchema> =>
  jsonRpcReferenceFormatSchema.safeParse(format).success;

/**
 * Protocols whose operations go by name, with snapshots of their own format: GraphQL, MCP, and
 * JSON-RPC, published as OpenRPC or as a reference converted to it.
 */
export const protocolSourceFormatSchema = lazySchema(() =>
  z.enum(['graphql', 'mcp', 'openrpc', ...JSON_RPC_REFERENCE_FORMATS])
);

export type ProtocolFormat = z.infer<typeof protocolSourceFormatSchema>;

export const isProtocolFormat = (format: string | undefined): format is ProtocolFormat =>
  protocolSourceFormatSchema.safeParse(format).success;

/** The format of a protocol source's snapshot: converted references are kept as OpenRPC. */
export type ProtocolSnapshotFormat = 'graphql' | 'mcp' | 'openrpc';

export const protocolSnapshotFormat = (format: ProtocolFormat): ProtocolSnapshotFormat =>
  isJsonRpcReferenceFormat(format) ? 'openrpc' : format;

/** Formats read from several pages, which `pages` selects: Markdown references, Tenable Security Center's and Qualys's. */
export const isPagedReferenceFormat = (format: string | undefined): boolean =>
  markdownSourceFormatSchema.safeParse(format).success || isMultiPageHtmlFormat(format);

/**
 * Formats whose source fetches the `pages` it lists: Markdown and JSON-RPC references, and HTML
 * references of a page per operation.
 */
export const takesPages = (format: string | undefined): boolean =>
  markdownSourceFormatSchema.safeParse(format).success ||
  isJsonRpcReferenceFormat(format) ||
  isMultiPageHtmlFormat(format);

const patternOf = (pattern: string): RegExp | undefined => {
  try {
    return new RegExp(pattern);
  } catch {
    return undefined;
  }
};

const sourceSchema = lazySchema(() =>
  z
    .object({
      /**
       * The format the vendor publishes. Snapshots are OpenAPI 3.x JSON, except for GraphQL (SDL),
       * MCP (a `tools/list` result) and JSON-RPC (OpenRPC).
       */
      format: z.union([
        z.enum(['openapi', 'swagger', 'discovery', 'smithy']),
        markdownSourceFormatSchema,
        htmlSourceFormatSchema,
        protocolSourceFormatSchema,
      ]),
      /**
       * The spec, or for Markdown references, their `llms.txt` index, or for an HTML reference, its
       * page. For GraphQL, a document with SDL or an introspection result; for MCP, one with a
       * `tools/list` result; for JSON-RPC, an OpenRPC document, or the reference its `pages` are
       * relative to.
       */
      url: z.url(),
      /**
       * GraphQL, MCP and JSON-RPC only: the URLs the connector calls, as the spec's URL can't tell.
       */
      endpoints: z.array(z.url()).min(1).optional(),
      /**
       * MCP only: the tool documents the server's tools are assembled from, as URLs absolute or
       * relative to `url`, for a vendor that publishes a document per tool rather than a
       * `tools/list` result. Without them, `url` itself serves the tool list.
       */
      tools: z.array(z.string().min(1)).min(1).optional(),
      /**
       * Markdown references: URL prefixes, absolute or relative to the index, of the pages to
       * fetch,
       * such as the folders of the API groups the connector calls. Tenable.sc and Qualys: the reference pages of
       * the operations the connector calls, relative to `url`, the folder of the reference. JSON-RPC references: the pages
       * of the methods the connector calls, relative to `url`, such as `host/get`.
       */
      pages: z.array(z.string().min(1)).min(1).optional(),
      /**
       * Set when the vendor only serves this spec to a request carrying credentials, so it was
       * captured once and committed as the snapshot. It is never fetched again: `--refresh` and
       * `--drift` read the snapshot, and drift reports the source as `captured` rather than
       * unreachable. It can't have a `latest`, which would need the vendor's newer version fetched.
       * Refreshing it means capturing it again, by hand, with credentials. Needs a `note` saying
       * what the capture took.
       */
      captured: z.literal(true).optional(),
      /**
       * Set when the vendor only serves this spec to a request carrying credentials that Elastic
       * holds for the purpose (a free-tier account, used for nothing else). Unlike a `captured`
       * source it is fetched like any other, so `--drift` and `--refresh` follow it. `secret` names the Vault
       * secret, which the pipeline hands to the run as the environment variable
       * `CONNECTOR_VENDOR_API_SECRET_<SECRET>`; the credential is only ever sent to the source's own
       * origin, as the `header` (`authorization` by default) with the `scheme` in front of it
       * (`Bearer` by default; `none` sends the secret as it is). A 401 or 403 means the credential
       * lapsed, which the drift report names as such rather than as a change of the vendor's API.
       */
      authenticated: z
        .object({
          secret: z.string().regex(/^[a-z][a-z0-9_]*$/, 'lowercase snake_case, such as box'),
          header: z
            .string()
            .regex(/^[a-z][a-z0-9-]*$/, 'a lowercase header name')
            .optional(),
          scheme: z.string().min(1).optional(),
          /**
           * How the spec is fetched. `get` (the default) reads the document at `url`. `introspection`
           * (GraphQL) sends an introspection query to `url`, the server's endpoint, and
           * `tools_list` (MCP, without `tools`) starts a session with the server at `url` and lists
           * its tools.
           */
          fetch: z.enum(['get', 'introspection', 'tools_list']).optional(),
          /**
           * Set when the credential is an OAuth client, not a token: the check exchanges it for an
           * access token at `tokenUrl` once per run and sends that, as the `header` and `scheme`
           * say. The Vault fields are then `<secret>_client_id` and, for `client_credentials`,
           * `<secret>_client_secret`; for `refresh_token`, `<secret>_refresh_token`, and
           * `<secret>_client_secret` where the app has one. A refresh token the vendor rotates
           * can't be kept up to date, so it needs one that stays valid. `params` are extra form
           * fields the vendor's token request needs and that aren't secret, such as Box's
           * `box_subject_type` and `box_subject_id`.
           */
          oauth: z
            .object({
              grant: z.enum(['client_credentials', 'refresh_token']),
              tokenUrl: z.url().refine((url) => url.startsWith('https://'), {
                message: 'The token URL has to be https, as the client secret goes to it',
              }),
              scope: z.string().min(1).optional(),
              params: z.record(z.string().min(1), z.string()).optional(),
              /** Where the client ID and secret go: the form body (default) or a Basic header. */
              clientAuth: z.enum(['body', 'basic']).optional(),
            })
            .strict()
            .optional(),
        })
        .strict()
        .optional(),
      /**
       * Set when the vendor publishes no way to follow its spec: the URL names a version, a commit
       * or a dated file, and a newer one lives at another URL. The source is fetched as any other,
       * so a vendor that removes it still raises an issue. Drift copies the mark into its report, as
       * `unchanged` can't show a vendor change for such a source. Refreshing
       * it means moving the URL. Needs a `note` saying why it can't follow the vendor.
       */
      pinned: z.literal(true).optional(),
      /**
       * Where to learn that the vendor has published a newer version than the one the source's URL
       * names: a page or API response, and a pattern with one capture group that finds a version in
       * it and in the URL, such as `/network/(v\d+(?:\.\d+)+)`. `--drift` fetches the page, takes
       * the highest version it names, and when that is above the URL's, checks the connector against
       * the newer version.
       */
      latest: z
        .object({
          url: z.url(),
          pattern: z.string().min(1),
          /**
           * The newer version's URL, where it isn't the source's URL with the version replaced:
           * Azure App Service, for one, renamed its file. `{version}` stands for the version, and
           * `{match}` for all the pattern matched around it in the page, for a URL that depends on
           * more than the version, such as Azure's `stable/` or `preview/` folder.
           */
          next: z
            .string()
            .refine((next) => next.includes('{version}') || next.includes('{match}'), {
              message: '"latest.next" needs {version} or {match}',
            })
            .optional(),
          /**
           * Set when the connector sends the version itself, such as Azure's `api-version` or
           * GitHub's `X-GitHub-Api-Version`. Moving such a source changes what the connector calls,
           * so the drift check never moves it: a newer version it passes against gets an issue to
           * move the source and the version the connector sends together.
           */
          sentByConnector: z.literal(true).optional(),
        })
        .strict()
        .optional(),
      /** The spec's `info.version`, when it has one. */
      apiVersion: z.string().optional(),
      /** When the snapshot last changed, as an ISO date-time. */
      fetchedAt: z.iso.datetime(),
      /** Written by hand, e.g. to explain an unusual source such as a vendor test fixture. */
      note: z.string().min(1).optional(),
    })
    .strict()
    .refine(
      ({ format, pages }) =>
        pages === undefined
          ? !isJsonRpcReferenceFormat(format) && !isMultiPageHtmlFormat(format)
          : takesPages(format),
      {
        message:
          '"pages" applies to Markdown, Tenable.sc, Qualys and JSON-RPC references, and JSON-RPC, Tenable.sc and Qualys references need it',
        path: ['pages'],
      }
    )
    .refine(({ format, endpoints }) => isProtocolFormat(format) === (endpoints !== undefined), {
      message: 'GraphQL, MCP and JSON-RPC sources need "endpoints", and other sources have none',
      path: ['endpoints'],
    })
    .refine(({ format, tools }) => tools === undefined || format === 'mcp', {
      message: '"tools" only applies to MCP sources',
      path: ['tools'],
    })
    .refine(({ captured, note }) => captured === undefined || note !== undefined, {
      message: 'A captured source needs a "note" saying what capturing it took',
      path: ['note'],
    })
    .refine(({ pinned, note }) => pinned === undefined || note !== undefined, {
      message: 'A pinned source needs a "note" saying why it can\'t follow the vendor',
      path: ['note'],
    })
    .refine(({ latest }) => latest === undefined || patternOf(latest.pattern) !== undefined, {
      message: '"latest" needs a pattern that is a valid regular expression',
      path: ['latest', 'pattern'],
    })
    .refine(
      ({ latest, url }) => {
        const pattern = latest && patternOf(latest.pattern);
        return pattern === undefined || pattern.exec(url)?.[1] !== undefined;
      },
      {
        message: '"latest" needs a pattern with a capture group that finds a version in "url"',
        path: ['latest'],
      }
    )
    .refine(
      ({ authenticated, format, tools }) =>
        authenticated?.fetch === undefined ||
        authenticated.fetch === 'get' ||
        (authenticated.fetch === 'introspection' && format === 'graphql') ||
        (authenticated.fetch === 'tools_list' && format === 'mcp' && tools === undefined),
      {
        message:
          'authenticated.fetch introspection is for GraphQL sources, and tools_list for MCP sources without "tools"',
        path: ['authenticated', 'fetch'],
      }
    )
    .refine(
      ({ authenticated, captured }) => authenticated === undefined || captured === undefined,
      {
        message: 'A source is captured or authenticated, not both: a captured one is never fetched',
        path: ['authenticated'],
      }
    )
    .refine(({ pinned, captured }) => pinned === undefined || captured === undefined, {
      message: 'A source is captured or pinned, not both: a captured one is never fetched',
      path: ['pinned'],
    })
    .refine(({ latest, captured }) => latest === undefined || captured === undefined, {
      message: 'A captured source has no "latest": it is never fetched, so it is captured again',
      path: ['latest'],
    })
    // A source moved to a URL the pattern can't read the version of would fail this check.
    .refine(
      ({ latest, url }) => {
        const pattern = latest?.next === undefined ? undefined : patternOf(latest.pattern);
        const [match, version] = pattern?.exec(url) ?? [];
        return (
          latest?.next === undefined ||
          match === undefined ||
          version === undefined ||
          pattern?.exec(
            latest.next.replaceAll('{version}', version).replaceAll('{match}', match)
          )?.[1] === version
        );
      },
      {
        message: '"latest.next" needs to give a URL that its pattern finds the version in',
        path: ['latest', 'next'],
      }
    )
);

const located = { in: z.enum(['query', 'body', 'header']).optional() };
const size = { sizeParam: z.string().min(1).optional() };
const cursorRequest = { cursorParam: z.string().min(1), ...size };
const offsetRequest = { offsetParam: z.string().min(1), ...size };
const pageRequest = {
  pageParam: z.string().min(1),
  ...size,
  firstPage: z.number().int().nonnegative().optional(),
};
const nextUrlRequestSchema = z.union([
  z.object(cursorRequest).strict(),
  z.object(offsetRequest).strict(),
  z.object(pageRequest).strict(),
]);
const defaultSize = { defaultSize: z.number().int().positive().optional() };
const itemsPath = z.string();
const totalResponseSchema = z.object({ itemsPath, totalPath: z.string().optional() }).strict();

const paginationSchema = lazySchema(() =>
  z.discriminatedUnion('style', [
    z
      .object({
        style: z.literal('cursor'),
        request: z.object({ ...cursorRequest, ...located }).strict(),
        response: z
          .object({
            in: z.enum(['body', 'header', 'last_item']).optional(),
            itemsPath,
            nextPath: z.string().min(1),
            hasMorePath: z.string().optional(),
          })
          .strict(),
        end: z.enum(['empty_string', 'null', 'missing']).optional(),
        ...defaultSize,
      })
      .strict()
      .refine(({ response, end }) => response.in !== 'last_item' || end === undefined, {
        message: '"end" does not apply to a cursor held in the last item',
        path: ['end'],
      }),
    z
      .object({
        style: z.literal('offset'),
        request: z.object({ ...offsetRequest, ...located }).strict(),
        response: totalResponseSchema,
        ...defaultSize,
      })
      .strict(),
    z
      .object({
        style: z.literal('page'),
        request: z.object({ ...pageRequest, ...located }).strict(),
        response: totalResponseSchema,
        ...defaultSize,
      })
      .strict(),
    z
      .object({
        style: z.literal('link'),
        request: nextUrlRequestSchema,
        response: z.object({ itemsPath }).strict(),
        ...defaultSize,
      })
      .strict(),
    z
      .object({
        style: z.literal('next_url'),
        /** Omitted when the next URL is opaque (Azure's `nextLink`); the emulator pages it itself. */
        request: nextUrlRequestSchema.optional(),
        response: z.object({ itemsPath, nextPath: z.string().min(1) }).strict(),
        end: z.enum(['null', 'missing']).optional(),
        ...defaultSize,
      })
      .strict(),
  ])
);

const operationSchema = lazySchema(() =>
  z
    .object({
      source: z.string(),
      /** Lowercase, as in the spec. */
      method: z.string(),
      /** The path template, as in the spec. */
      path: z.string(),
      /**
       * How the operation pages, for the contract emulator; `none` for list-like operations that
       * return everything in one response.
       */
      pagination: z.union([z.literal('none'), paginationSchema]).optional(),
    })
    .strict()
);

/** A GraphQL root field (`query boards`) or MCP tool, as the contract emulator names it. */
const namedOperationSchema = z
  .object({
    source: z.string(),
    name: z.string(),
  })
  .strict();

const unmatchedSchema = lazySchema(() =>
  z
    .object({
      method: z.string(),
      /**
       * The URL path the action requested, which matches no operation of any source. A `{name}`
       * segment matches any value, e.g. `/monitor/{monitor_id}/mute`.
       */
      path: z.string(),
      /** Why this is expected, e.g. an endpoint the vendor spec omits, with a link to follow up. */
      reason: z.string().min(1),
      /**
       * `removed`: the vendor removed the endpoint, so the action is broken rather than unchecked.
       * The drift check then fails the action and keeps the connector's issue open until it is fixed.
       */
      status: z.literal('removed').optional(),
    })
    .strict()
);

/** A source name is lowercase snake_case, since its snapshot file takes the name. */
export const SOURCE_NAME_PATTERN = /^[a-z0-9]+(_[a-z0-9]+)*$/;

const sourceNameSchema = z
  .string()
  .regex(SOURCE_NAME_PATTERN, 'A source name is lowercase snake_case, such as v2 or users_v1');

/** `vendor_api/manifest.json`: the vendor specs a connector depends on and what it calls. */
export const vendorApiManifestSchema = z
  .object({
    sources: z.record(sourceNameSchema, sourceSchema),
    /** Per action, the vendor operations it calls, sorted. */
    operations: z.record(z.string(), z.array(z.union([operationSchema, namedOperationSchema]))),
    /** Per action, acknowledged requests that match no vendor operation. */
    unmatched: z.record(z.string(), z.array(unmatchedSchema)).optional(),
  })
  .strict();

export type VendorApiManifest = z.infer<typeof vendorApiManifestSchema>;
export type ManifestOperation = z.infer<typeof operationSchema>;
type ManifestNamedOperation = z.infer<typeof namedOperationSchema>;
export type ManifestCall = ManifestOperation | ManifestNamedOperation;
export type ManifestSource = z.infer<typeof sourceSchema>;
export type MarkdownSourceFormat = z.infer<typeof markdownSourceFormatSchema>;
export type HtmlSourceFormat = z.infer<typeof htmlSourceFormatSchema>;
export type JsonRpcReferenceFormat = z.infer<typeof jsonRpcReferenceFormatSchema>;
export type UnmatchedRequest = z.infer<typeof unmatchedSchema>;
export type UnmatchedStatus = NonNullable<UnmatchedRequest['status']>;
export type ManifestPagination = NonNullable<ManifestOperation['pagination']>;

export const isNamedCall = (call: ManifestCall): call is ManifestNamedOperation => 'name' in call;

/**
 * The operations a manifest recorded, for a path several sources describe to stay on the source it
 * was recorded from. Named operations, which GraphQL, MCP and JSON-RPC sources record, are matched
 * by name.
 */
export const preferredOperationsOf = (manifest?: VendorApiManifest): ManifestOperation[] =>
  Object.values(manifest?.operations ?? {})
    .flat()
    .filter((call): call is ManifestOperation => !isNamedCall(call));

/** Whether a request path fits a path template, where a `{name}` segment matches any segment. */
export const matchesPathTemplate = (template: string, requestPath: string): boolean => {
  const expected = template.split('/');
  const actual = requestPath.split('/');
  return (
    expected.length === actual.length &&
    expected.every((segment, index) => segment === actual[index] || /^\{[^/{}]+\}$/.test(segment))
  );
};

export const parseManifest = (json: string): VendorApiManifest =>
  vendorApiManifestSchema.parse(JSON.parse(json));

export const serializeManifest = (manifest: VendorApiManifest): string =>
  toStableJson(vendorApiManifestSchema.parse(manifest));
