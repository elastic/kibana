/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { appendPointer, resolveObject } from '../../schema/json_pointer';
import { isRecord } from '../../schema/schema_walk';
import type {
  ContractOperation,
  Credential,
  FixedQueryParameter,
  MediaTypeContent,
  OperationParameter,
  OperationServer,
  ParameterLocation,
  SecurityRequirement,
} from '../../contract/operation';
import type { ContractSpec, OpenApiDocument, SpecSchema } from '../../schema/types';

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace', 'query'];

// `querystring` parameters are described by `content`, to which `style` does not apply.
const DEFAULT_STYLES: Readonly<Record<ParameterLocation, string>> = {
  path: 'simple',
  query: 'form',
  querystring: 'form',
  header: 'simple',
  cookie: 'form',
};

/**
 * Keeps the Swagger 2.0 `collectionFormat` of a path or header parameter that OpenAPI 3 can't
 * express, such as `pipes`, so its array is read with that delimiter.
 */
export const COLLECTION_FORMAT_EXTENSION = 'x-collection-format';

const COLLECTION_DELIMITERS: Readonly<Record<string, string>> = { ssv: ' ', tsv: '\t', pipes: '|' };

const isParameterLocation = (value: unknown): value is ParameterLocation =>
  typeof value === 'string' && value in DEFAULT_STYLES;

const entriesOf = (value: unknown): Array<[string, unknown]> =>
  isRecord(value) ? Object.entries(value) : [];

// Paths and Responses objects allow `x-` specification extensions among their keys, unlike
// maps keyed by names such as headers and server variables, where `x-rate-limit` is a name.
const extensibleEntriesOf = (value: unknown): Array<[string, unknown]> =>
  entriesOf(value).filter(([key]) => !key.startsWith('x-'));

const toSchema = (owner: Record<string, unknown>, pointer: string): SpecSchema | undefined => {
  const { schema } = owner;
  return isRecord(schema) || typeof schema === 'boolean'
    ? { pointer: appendPointer(pointer, 'schema'), schema }
    : undefined;
};

type Resolve = (node: unknown, pointer: string) => ReturnType<typeof resolveObject>;

// `example` and the values of `examples`, which may be refs to `components/examples`.
const toExamples = (content: Record<string, unknown>, pointer: string, resolve: Resolve) => [
  ...(content.example === undefined ? [] : [content.example]),
  ...entriesOf(content.examples).flatMap(([name, example]) => {
    if (!isRecord(example)) {
      return [];
    }
    const { value } = resolve(example, appendPointer(pointer, 'examples', name)).value;
    return value === undefined ? [] : [value];
  }),
];

const toContents = (
  owner: Record<string, unknown>,
  pointer: string,
  resolve: Resolve
): MediaTypeContent[] =>
  entriesOf(owner.content).map(([mediaType, content]) => {
    const contentPointer = appendPointer(pointer, 'content', mediaType);
    return {
      mediaType,
      schema: isRecord(content) ? toSchema(content, contentPointer) : undefined,
      examples: isRecord(content) ? toExamples(content, contentPointer, resolve) : [],
    };
  });

const toServers = (servers: unknown): OperationServer[] | undefined => {
  if (!Array.isArray(servers) || servers.length === 0) {
    return undefined;
  }
  return servers.filter(isRecord).map(({ url, variables }) => ({
    url: String(url),
    variables: Object.fromEntries(
      entriesOf(variables).map(([name, variable]) => {
        const { default: fallback, enum: values } = isRecord(variable) ? variable : {};
        return [
          name,
          {
            default: String(fallback),
            enum: Array.isArray(values) ? values.map(String) : undefined,
            ...(isRecord(variable) && variable['x-path-parameter'] === true
              ? { pathParameter: true as const }
              : {}),
          },
        ];
      })
    ),
  }));
};

const toCredential = (scheme: Record<string, unknown>): Credential | undefined => {
  const { type, in: location, name } = scheme;
  if (type === 'apiKey' && typeof name === 'string') {
    return location === 'header' || location === 'query' || location === 'cookie'
      ? { in: location, name }
      : undefined;
  }
  if (type === 'http' && typeof scheme.scheme === 'string') {
    return { in: 'authorization', scheme: scheme.scheme.toLowerCase() };
  }
  if (type === 'oauth2' || type === 'openIdConnect') {
    return { in: 'authorization', scheme: 'bearer' };
  }
  return undefined;
};

// The `name=value` pairs of an `x-ms-paths` key, decoded as `URL.searchParams` decodes a
// request's. Bare tokens such as `flat` in `/{containerName}?restype=container&comp=list&flat`
// only tell keys apart for AutoRest: clients never send them. Pairs named in `optional` may be
// left out of a request.
const toFixedQuery = (
  path: string,
  optional: readonly unknown[] = []
): FixedQueryParameter[] | undefined => {
  const start = path.indexOf('?');
  if (start === -1) {
    return undefined;
  }
  const pairs = path
    .slice(start + 1)
    .split('&')
    .filter((pair) => pair.includes('='));
  const fixed = [...new URLSearchParams(pairs.join('&'))].map(([name, value]) => ({
    name,
    value,
    ...(optional.includes(name) ? { optional: true as const } : {}),
  }));
  return fixed.length > 0 ? fixed : undefined;
};

const getDialect = ({ openapi, swagger, smithy }: OpenApiDocument): ContractSpec['dialect'] => {
  if (swagger === '2.0' || typeof smithy === 'string') {
    throw new Error(
      `${smithy ? 'Smithy models' : 'Swagger 2.0 documents'} must be converted to OpenAPI 3.x ` +
        'before they are loaded'
    );
  }
  const version = typeof openapi === 'string' ? openapi : '';
  if (version.startsWith('3.0.')) {
    return 'openapi-3.0';
  }
  if (/^3\.[1-9]\d*\./.test(version)) {
    return 'draft-2020-12';
  }
  throw new Error(`Unsupported spec version ${version || 'unknown'}; expected OpenAPI 3.x`);
};

/**
 * Indexes the operations of an OpenAPI 3.x document.
 * Parameter, request body, response and header refs are resolved, while schemas stay in place
 * in a copy of the document, so their refs keep resolving against it and large specs such as
 * Microsoft Graph load quickly.
 */
export const loadOperations = (input: OpenApiDocument, source?: string): ContractOperation[] => {
  const openApi = structuredClone(input);
  const spec: ContractSpec = {
    document: openApi,
    dialect: getDialect(openApi),
    ...(source === undefined ? {} : { source }),
  };
  const { document } = spec;
  const resolve = (node: unknown, pointer: string) => resolveObject(document, node, pointer);
  const rootServers = toServers(document.servers) ?? [];
  const { securitySchemes } = isRecord(document.components) ? document.components : {};
  const schemes = new Map(
    entriesOf(securitySchemes).map(([name, scheme]) => {
      const pointer = appendPointer('/components/securitySchemes', name);
      return [name, isRecord(scheme) ? toCredential(resolve(scheme, pointer).value) : undefined];
    })
  );
  const scoped = new Set(
    entriesOf(securitySchemes).flatMap(([name, scheme]) => {
      const pointer = appendPointer('/components/securitySchemes', name);
      const { type } = isRecord(scheme) ? resolve(scheme, pointer).value : {};
      return type === 'oauth2' || type === 'openIdConnect' ? [name] : [];
    })
  );
  // Operation `security` replaces the document's, and `[]` removes it.
  const toSecurity = (requirements: unknown): SecurityRequirement[] =>
    (Array.isArray(requirements) ? requirements : []).filter(isRecord).map((requirement) =>
      Object.entries(requirement).map(([name, scopes]) => {
        const listed = Array.isArray(scopes)
          ? scopes.filter((scope): scope is string => typeof scope === 'string')
          : [];
        return {
          name,
          credential: schemes.get(name),
          ...(scoped.has(name) && listed.length > 0 ? { scopes: listed } : {}),
        };
      })
    );
  const rootSecurity = toSecurity(document.security);

  const toParameters = (parameters: unknown, pointer: string): OperationParameter[] =>
    (Array.isArray(parameters) ? parameters : []).flatMap((node, index) => {
      const { value, pointer: resolved } = resolve(node, appendPointer(pointer, index));
      if (!isParameterLocation(value.in)) {
        return [];
      }
      const style = typeof value.style === 'string' ? value.style : DEFAULT_STYLES[value.in];
      const explode = typeof value.explode === 'boolean' ? value.explode : style === 'form';
      const required = value.in === 'path' || value.required === true;
      const [content] = toContents(value, resolved, resolve);
      const delimiter =
        value.in === 'path' || value.in === 'header'
          ? COLLECTION_DELIMITERS[String(value[COLLECTION_FORMAT_EXTENSION])]
          : undefined;
      return [
        {
          name: String(value.name),
          in: value.in,
          required,
          style,
          explode,
          schema: toSchema(value, resolved),
          content,
          ...(value.in === 'path' && value['x-ms-skip-url-encoding'] === true
            ? { multiSegment: true as const }
            : {}),
          ...(delimiter === undefined ? {} : { delimiter }),
        },
      ];
    });

  // A Path Item `$ref` may have sibling fields; those take precedence over the referenced item.
  const toPathItemFields = (node: unknown, pointer: string) => {
    const local = isRecord(node) ? node : {};
    const referenced = typeof local.$ref === 'string' ? resolve(node, pointer) : undefined;
    return (field: string): { value: unknown; pointer: string } =>
      field in local || !referenced
        ? { value: local[field], pointer: appendPointer(pointer, field) }
        : { value: referenced.value[field], pointer: appendPointer(referenced.pointer, field) };
  };

  // AutoRest specs such as Azure Blob Storage's put operations that only differ in fixed query
  // parameters, e.g. `/?comp=list`, under `x-ms-paths`.
  const pathItems = [
    ...extensibleEntriesOf(document.paths).map(([path, node]) => ({ path, node, in: '/paths' })),
    ...extensibleEntriesOf(document['x-ms-paths']).map(([path, node]) => ({
      path,
      node,
      in: '/x-ms-paths',
    })),
  ];

  return pathItems.flatMap(({ path, node, in: container }) => {
    const field = toPathItemFields(node, appendPointer(container, path));
    const itemParameters = field('parameters');
    const inheritedParameters = toParameters(itemParameters.value, itemParameters.pointer);
    const itemServers = toServers(field('servers').value);
    const additional = field('additionalOperations');

    const operations = [
      ...HTTP_METHODS.map((method) => ({ method, ...field(method) })),
      ...entriesOf(additional.value).map(([method, value]) => ({
        method: method.toLowerCase(),
        value,
        pointer: appendPointer(additional.pointer, method),
      })),
    ];

    const fixedQueryOf = (operation: Record<string, unknown>) => {
      const optional = operation['x-optional-fixed-query'];
      const fixedQuery = toFixedQuery(path, Array.isArray(optional) ? optional : []);
      return fixedQuery ? { fixedQuery } : {};
    };

    return operations.flatMap(({ method, value: operation, pointer }): ContractOperation[] => {
      if (!isRecord(operation)) {
        return [];
      }
      const ownParameters = toParameters(
        operation.parameters,
        appendPointer(pointer, 'parameters')
      );
      // Operation parameters override path item parameters with the same name and location.
      const inherited = inheritedParameters.filter(
        ({ name, in: location }) =>
          !ownParameters.some((own) => own.name === name && own.in === location)
      );
      const body = isRecord(operation.requestBody)
        ? resolve(operation.requestBody, appendPointer(pointer, 'requestBody'))
        : undefined;

      return [
        {
          id:
            typeof operation.operationId === 'string'
              ? operation.operationId
              : `${method.toUpperCase()} ${path}`,
          method,
          path,
          ...fixedQueryOf(operation),
          servers: toServers(operation.servers) ?? itemServers ?? rootServers,
          parameters: [...inherited, ...ownParameters],
          requestBody: body && {
            required: body.value.required === true,
            contents: toContents(body.value, body.pointer, resolve),
          },
          responses: extensibleEntriesOf(operation.responses).map(([code, response]) => {
            const { value, pointer: resolved } = resolve(
              response,
              appendPointer(pointer, 'responses', code)
            );
            return {
              code,
              contents: toContents(value, resolved, resolve),
              headers: entriesOf(value.headers).map(([name, header]) => {
                const target = resolve(header, appendPointer(resolved, 'headers', name));
                return {
                  name,
                  required: target.value.required === true,
                  schema: toSchema(target.value, target.pointer),
                };
              }),
            };
          }),
          security: Array.isArray(operation.security)
            ? toSecurity(operation.security)
            : rootSecurity,
          spec,
        },
      ];
    });
  });
};
