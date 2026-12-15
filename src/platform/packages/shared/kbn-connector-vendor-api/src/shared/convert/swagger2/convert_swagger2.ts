/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { omit } from 'lodash';
import type { JsonSchema, OpenApiDocument } from '../../../emulator/schema/types';
import {
  COLLECTION_FORMAT_EXTENSION,
  MS_PATHS_EXTENSION,
  MS_SKIP_URL_ENCODING_EXTENSION,
} from '../../../emulator/contract/extensions';
import { isRecord } from '../../../emulator/schema/schema_walk';
import { resolveLocalRef } from '../../../emulator/schema/json_tree';

type Node = Record<string, unknown>;

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch'];

// Keywords that Swagger 2.0 puts directly on non-body parameters, items and headers.
const SCHEMA_KEYWORDS = [
  'type',
  'format',
  'items',
  'default',
  'enum',
  'maximum',
  'exclusiveMaximum',
  'minimum',
  'exclusiveMinimum',
  'maxLength',
  'minLength',
  'pattern',
  'maxItems',
  'minItems',
  'uniqueItems',
  'multipleOf',
];

const COLLECTION_STYLES: Readonly<Record<string, { style?: string; explode: boolean }>> = {
  csv: { explode: false },
  ssv: { style: 'spaceDelimited', explode: false },
  tsv: { style: 'tabDelimited', explode: false },
  pipes: { style: 'pipeDelimited', explode: false },
  multi: { style: 'form', explode: true },
};

const FORM_MEDIA_TYPES = ['application/x-www-form-urlencoded', 'multipart/form-data'];

const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const asStrings = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.length > 0 ? value.map(String) : undefined;

const toSchema = (node: Node): JsonSchema => {
  const schema: JsonSchema = {};
  for (const keyword of SCHEMA_KEYWORDS) {
    if (node[keyword] !== undefined) {
      schema[keyword] =
        keyword === 'items' && isRecord(node.items) ? toSchema(node.items) : node[keyword];
    }
  }
  return schema;
};

// Keywords whose values are instance data, such as an example with a `discriminator` field.
const DATA_KEYWORDS = new Set(['example', 'examples', 'default', 'enum', 'const', 'x-example']);

// Keywords whose values map names to schemas or other objects, so their keys aren't keywords.
const MAP_KEYWORDS = new Set([
  'properties',
  'patternProperties',
  'definitions',
  'schemas',
  'securitySchemes',
  'paths',
  'responses',
  'headers',
  'content',
]);

// Rewrites schema refs and the schema keywords that differ between Swagger 2.0 and OpenAPI 3.0.
const convertSchemas = (node: unknown, seen = new WeakSet<object>(), isMap = false): void => {
  if (typeof node !== 'object' || node === null || seen.has(node)) {
    return;
  }
  seen.add(node);
  if (Array.isArray(node)) {
    node.forEach((child) => convertSchemas(child, seen));
    return;
  }
  if (isRecord(node) && !isMap) {
    if (typeof node.$ref === 'string') {
      node.$ref = node.$ref.replace(/^#\/definitions\//, '#/components/schemas/');
    }
    if (node['x-nullable'] === true) {
      node.nullable = true;
    }
    if (node.type === 'file') {
      Object.assign(node, { type: 'string', format: 'binary' });
    }
    if (typeof node.discriminator === 'string') {
      node.discriminator = { propertyName: node.discriminator };
    }
  }
  for (const [key, child] of Object.entries(node)) {
    if (isMap || !DATA_KEYWORDS.has(key)) {
      convertSchemas(child, seen, !isMap && MAP_KEYWORDS.has(key));
    }
  }
};

const toParameter = (parameter: Node): Node => {
  const { name, in: location, required, description, collectionFormat } = parameter;
  const serialization =
    parameter.type === 'array' ? COLLECTION_STYLES[String(collectionFormat ?? 'csv')] : undefined;
  return {
    name,
    in: location,
    required,
    description,
    ...(parameter[MS_SKIP_URL_ENCODING_EXTENSION] === undefined
      ? {}
      : { [MS_SKIP_URL_ENCODING_EXTENSION]: parameter[MS_SKIP_URL_ENCODING_EXTENSION] }),
    schema: toSchema(parameter),
    ...(serialization && (location === 'query' || serialization.style === undefined)
      ? { style: serialization.style, explode: serialization.explode }
      : {}),
    // OpenAPI 3 has no delimited styles outside the query string.
    ...(serialization?.style && location !== 'query'
      ? { [COLLECTION_FORMAT_EXTENSION]: collectionFormat }
      : {}),
  };
};

// Swagger 2.0 response `examples` map media types to example values.
const toContent = (mediaTypes: readonly string[], schema: unknown, examples?: unknown): Node =>
  Object.fromEntries(
    mediaTypes.map((mediaType) => {
      const example = isRecord(examples) ? examples[mediaType] : undefined;
      return [
        mediaType,
        {
          ...(isRecord(schema) ? { schema } : {}),
          ...(example === undefined ? {} : { example }),
        },
      ];
    })
  );

// Swagger 2.0 sends form fields as `formData` parameters; OpenAPI 3.0 as one object schema.
const toFormBody = (fields: readonly Node[], consumes: readonly string[]): Node => {
  const declared = consumes.filter((mediaType) => FORM_MEDIA_TYPES.includes(mediaType));
  const hasFile = fields.some(({ type }) => type === 'file');
  const mediaTypes = declared.length > 0 ? declared : [FORM_MEDIA_TYPES[hasFile ? 1 : 0]];
  const required = fields
    .filter((field) => field.required === true)
    .map(({ name }) => String(name));
  return {
    required: required.length > 0,
    content: toContent(mediaTypes, {
      type: 'object',
      properties: Object.fromEntries(fields.map((field) => [String(field.name), toSchema(field)])),
      ...(required.length > 0 ? { required } : {}),
    }),
  };
};

const toResponse = (response: Node, produces: readonly string[]): Node => ({
  description: response.description ?? '',
  ...(response.schema === undefined
    ? {}
    : { content: toContent(produces, response.schema, response.examples) }),
  ...(isRecord(response.headers)
    ? {
        headers: Object.fromEntries(
          Object.entries(response.headers).map(([name, header]) => [
            name,
            { schema: isRecord(header) ? toSchema(header) : {} },
          ])
        ),
      }
    : {}),
});

const OAUTH2_FLOWS: Readonly<Record<string, string>> = {
  implicit: 'implicit',
  password: 'password',
  application: 'clientCredentials',
  accessCode: 'authorizationCode',
};

const toSecuritySchemes = (definitions: unknown): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(isRecord(definitions) ? definitions : {}).flatMap(([name, definition]) => {
      if (!isRecord(definition)) {
        return [];
      }
      const { type, flow, authorizationUrl, tokenUrl, scopes, description } = definition;
      const described = typeof description === 'string' ? { description } : {};
      if (type === 'basic') {
        return [[name, { type: 'http', scheme: 'basic', ...described }]];
      }
      if (type === 'oauth2' && typeof flow === 'string' && flow in OAUTH2_FLOWS) {
        const urls = { authorizationUrl, tokenUrl };
        const flowUrls = Object.fromEntries(
          Object.entries(urls).filter(([, url]) => typeof url === 'string')
        );
        const flows = {
          [OAUTH2_FLOWS[flow]]: { ...flowUrls, scopes: isRecord(scopes) ? scopes : {} },
        };
        return [[name, { type, flows, ...described }]];
      }
      return [[name, definition]];
    })
  );

/**
 * Converts a Swagger 2.0 document to OpenAPI 3.0, so it can be loaded like any other spec.
 * Parameter and response refs are inlined; schema refs keep pointing at the converted
 * `components.schemas`, and security definitions become `components.securitySchemes`.
 */
interface ServerVariable {
  default: string;
  enum?: string[];
}

const SCHEME_PREFIX = /^([a-z][a-z\d+.-]*):\/\//i;

/**
 * The servers of AutoRest's `x-ms-parameterized-host`, which Azure data-plane specs use in place
 * of `host`: its `hostTemplate` with each parameter as a server variable, as in
 * `{endpoint}/{apiVersion}`. Without `useSchemePrefix`, the first parameter holds the scheme
 * too, as `https://api.loganalytics.io` does; it becomes the URL's scheme, so the variable holds
 * just the host, which a server variable can match.
 */
const toParameterizedHost = (
  document: Node,
  resolve: (node: unknown) => Node
):
  | ((schemes: readonly string[], basePath: string) => Array<Record<string, unknown>>)
  | undefined => {
  const extension = document['x-ms-parameterized-host'];
  if (!isRecord(extension) || typeof extension.hostTemplate !== 'string') {
    return undefined;
  }
  const { hostTemplate } = extension;
  const parameters = Array.isArray(extension.parameters) ? extension.parameters.map(resolve) : [];
  const variables: Record<string, ServerVariable> = {};
  for (const { name, default: fallback, enum: values } of parameters) {
    if (typeof name !== 'string') continue;
    const options = asStrings(values);
    variables[name] = {
      default: typeof fallback === 'string' ? fallback : (options?.[0] ?? ''),
      ...(options ? { enum: options } : {}),
    };
  }
  const withVariables = (url: string) =>
    Object.keys(variables).length > 0 ? { url, variables } : { url };
  if (extension.useSchemePrefix !== false) {
    return (schemes, basePath) =>
      schemes.map((scheme) => withVariables(`${scheme}://${hostTemplate}${basePath}`));
  }
  const [, first] = /^\{([^}]+)\}/.exec(hostTemplate) ?? [];
  const firstVariable = first === undefined ? undefined : variables[first];
  if (firstVariable === undefined) {
    return (_schemes, basePath) => [withVariables(`${hostTemplate}${basePath}`)];
  }
  const scheme = SCHEME_PREFIX.exec(firstVariable.default)?.[1];
  variables[first] = {
    ...firstVariable,
    default: firstVariable.default.replace(SCHEME_PREFIX, ''),
  };
  return (schemes, basePath) =>
    (scheme ? [scheme] : schemes).map((each) =>
      withVariables(`${each}://${hostTemplate}${basePath}`)
    );
};

export const convertSwagger2 = (source: OpenApiDocument): OpenApiDocument => {
  const document = structuredClone(source);
  const resolve = (node: unknown): Node => {
    const resolved = resolveLocalRef(document, node);
    if (!isRecord(resolved) || typeof resolved.$ref === 'string') {
      throw new Error(`Unresolvable $ref ${isRecord(node) ? String(node.$ref) : ''}`);
    }
    return resolved;
  };
  const rootProduces = asStrings(document.produces) ?? ['application/json'];
  const rootConsumes = asStrings(document.consumes) ?? ['application/json'];
  const basePath =
    typeof document.basePath === 'string' ? document.basePath.replace(/\/+$/, '') : '';
  const rootSchemes = asStrings(document.schemes) ?? ['https'];
  const parameterizedHost = toParameterizedHost(document, resolve);
  const toServers = (schemes: readonly string[]) =>
    typeof document.host === 'string'
      ? schemes.map((scheme) => ({ url: `${scheme}://${document.host}${basePath}` }))
      : (parameterizedHost?.(schemes, basePath) ?? [{ url: basePath || '/' }]);
  const servers = toServers(rootSchemes);

  const convertPaths = (items: unknown) =>
    Object.entries(isRecord(items) ? items : {}).map(([path, itemNode]) => {
      const item = resolve(itemNode);
      const itemParameters = asArray(item.parameters).map(resolve);
      const operations = HTTP_METHODS.flatMap((method) => {
        const operation = item[method];
        if (!isRecord(operation)) {
          return [];
        }
        const own = asArray(operation.parameters).map(resolve);
        const parameters = [
          ...itemParameters.filter(
            (inherited) =>
              !own.some(
                ({ name, in: location }) => name === inherited.name && location === inherited.in
              )
          ),
          ...own,
        ];
        const schemes = asStrings(operation.schemes);
        const produces = asStrings(operation.produces) ?? rootProduces;
        const consumes = asStrings(operation.consumes) ?? rootConsumes;
        const body = parameters.find((parameter) => parameter.in === 'body');
        const fields = parameters.filter((parameter) => parameter.in === 'formData');
        const requestBody = body
          ? { required: body.required === true, content: toContent(consumes, body.schema) }
          : fields.length > 0
            ? toFormBody(fields, consumes)
            : undefined;
        const { responses } = operation;
        return [
          [
            method,
            {
              ...omit(operation, ['parameters', 'produces', 'consumes', 'responses', 'schemes']),
              ...(schemes && typeof document.host === 'string'
                ? { servers: toServers(schemes) }
                : {}),
              parameters: parameters
                .filter(({ in: location }) => location !== 'body' && location !== 'formData')
                .map(toParameter),
              ...(requestBody ? { requestBody } : {}),
              responses: Object.fromEntries(
                Object.entries(isRecord(responses) ? responses : {}).map(([code, response]) => [
                  code,
                  code.startsWith('x-') ? response : toResponse(resolve(response), produces),
                ])
              ),
            },
          ],
        ];
      });
      return [path, Object.fromEntries(operations)];
    });
  const paths = Object.fromEntries(convertPaths(document.paths));
  // AutoRest's `x-ms-paths` hold operations that only differ in fixed query parameters.
  const msPaths = Object.fromEntries(convertPaths(document[MS_PATHS_EXTENSION]));

  const converted: OpenApiDocument = {
    openapi: '3.0.3',
    info: document.info,
    servers,
    paths,
    ...(Object.keys(msPaths).length > 0 ? { [MS_PATHS_EXTENSION]: msPaths } : {}),
    components: {
      schemas: isRecord(document.definitions) ? document.definitions : {},
      securitySchemes: toSecuritySchemes(document.securityDefinitions),
    },
    ...(Array.isArray(document.security) ? { security: document.security } : {}),
  };
  convertSchemas(converted);
  return converted;
};
