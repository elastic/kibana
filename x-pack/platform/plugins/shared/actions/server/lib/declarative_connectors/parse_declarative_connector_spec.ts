/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Document } from 'yaml';
import { isAlias, isScalar, parseDocument, Scalar } from 'yaml';
import type { AuthTypeDef } from '@kbn/connector-specs';
import { getAuthModeForAuthTypeId } from '@kbn/connector-specs';
import { authTypeSpecs } from '@kbn/connector-specs/server';
import { z, ZodError, lazySchema } from '@kbn/zod/v4';
import { assertConditionalValuesAreValid } from './conditional_values';
import { getPatternError, getRequiredGroupErrors, MAX_PATTERN_LENGTH } from './input_constraints';
import { getOriginConfig, getOriginError, type OriginConfig } from './request_origin';
import { isExactSpecVersion } from '../resolve_connector_spec_version';
import { assertSupportedSchemaVersion } from './schema_version';
import { tokenizeTemplate, TemplateFilterError } from './template_filters';
import type {
  DeclarativeConnectorSpec,
  DeclarativeJsonSchema,
  DeclarativeRequest,
  DeclarativeTemplateRoot,
} from './types';
import {
  findUnknownConditionPaths,
  getActionRequests,
  requestWhenSchema,
  validateRequestVariantList,
} from './request_variants';
import { responseMappingSchema } from './response_mapping';
import { declarativeFieldMetaSchema, DeclarativeConnectorSpecError } from './types';

const UNSAFE_PATH_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);
const TEMPLATE_ROOTS = new Set<DeclarativeTemplateRoot>(['input', 'config']);
const VERSION_FORMAT_MESSAGE = 'Expected a "major.minor" version such as "1.1".';

const featureIdSchema = lazySchema(() => z.enum(['workflows', 'agentBuilder']));

const matchesSchemaType = (value: unknown, type: DeclarativeJsonSchema['type']): boolean => {
  switch (type) {
    case 'object':
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'array':
      return Array.isArray(value);
    default: {
      const exhaustiveCheck: never = type;
      throw new DeclarativeConnectorSpecError(
        `Unsupported declarative schema type: ${exhaustiveCheck}`
      );
    }
  }
};

const requiredGroupsSchema = lazySchema(() =>
  z
    .array(z.object({ required: z.array(z.string()).min(1).max(16) }).strict())
    .min(2)
    .max(16)
);

const jsonSchema: z.ZodType<DeclarativeJsonSchema> = z.lazy(() =>
  z
    .object({
      type: z.enum(['object', 'string', 'number', 'integer', 'boolean', 'array']),
      properties: z.record(z.string(), jsonSchema).optional(),
      required: z.array(z.string()).optional(),
      items: jsonSchema.optional(),
      format: z.enum(['uri', 'ipv4', 'date-time']).optional(),
      description: z.string().optional(),
      default: z.unknown().optional(),
      minimum: z.number().optional(),
      maximum: z.number().optional(),
      minLength: z.number().int().nonnegative().optional(),
      maxLength: z.number().int().nonnegative().optional(),
      pattern: z.string().min(1).max(MAX_PATTERN_LENGTH).optional(),
      minItems: z.number().int().nonnegative().optional(),
      maxItems: z.number().int().nonnegative().optional(),
      oneOf: requiredGroupsSchema.optional(),
      anyOf: requiredGroupsSchema.optional(),
      enum: z
        .array(z.union([z.string(), z.number(), z.boolean()]))
        .min(1)
        .optional(),
      additionalProperties: z.boolean().optional(),
      meta: declarativeFieldMetaSchema.optional(),
    })
    .strict()
    .superRefine((definition, context) => {
      const reportUnsupportedField = (
        field: keyof DeclarativeJsonSchema,
        supportedType: string
      ) => {
        if (definition[field] !== undefined && definition.type !== supportedType) {
          context.addIssue({
            code: 'custom',
            path: [field],
            message: `"${field}" is only supported for ${supportedType} schemas.`,
          });
        }
      };
      const properties = definition.properties ?? {};
      if (definition.type === 'object') {
        for (const name of definition.required ?? []) {
          if (!(name in properties)) {
            context.addIssue({
              code: 'custom',
              path: ['required'],
              message: `Required field "${name}" has no property definition.`,
            });
          }
        }
      }
      reportUnsupportedField('properties', 'object');
      reportUnsupportedField('required', 'object');
      reportUnsupportedField('additionalProperties', 'object');
      reportUnsupportedField('items', 'array');
      reportUnsupportedField('format', 'string');
      reportUnsupportedField('minLength', 'string');
      reportUnsupportedField('maxLength', 'string');
      reportUnsupportedField('pattern', 'string');
      reportUnsupportedField('minItems', 'array');
      reportUnsupportedField('maxItems', 'array');
      reportUnsupportedField('oneOf', 'object');
      reportUnsupportedField('anyOf', 'object');
      if (
        definition.minItems !== undefined &&
        definition.maxItems !== undefined &&
        definition.minItems > definition.maxItems
      ) {
        context.addIssue({
          code: 'custom',
          path: ['minItems'],
          message: '"minItems" is higher than "maxItems".',
        });
      }
      const patternError =
        definition.pattern === undefined ? undefined : getPatternError(definition.pattern);
      if (patternError !== undefined) {
        context.addIssue({
          code: 'custom',
          path: ['pattern'],
          message: `Not a valid RE2 pattern: ${patternError}`,
        });
      }
      for (const key of ['oneOf', 'anyOf'] as const) {
        for (const message of getRequiredGroupErrors(definition[key] ?? [], properties)) {
          context.addIssue({ code: 'custom', path: [key], message });
        }
      }
      if (definition.type !== 'number' && definition.type !== 'integer') {
        if (definition.minimum !== undefined) {
          context.addIssue({
            code: 'custom',
            path: ['minimum'],
            message: '"minimum" is only supported for number or integer schemas.',
          });
        }
        if (definition.maximum !== undefined) {
          context.addIssue({
            code: 'custom',
            path: ['maximum'],
            message: '"maximum" is only supported for number or integer schemas.',
          });
        }
      }
      if (
        definition.default !== undefined &&
        !matchesSchemaType(definition.default, definition.type)
      ) {
        context.addIssue({
          code: 'custom',
          path: ['default'],
          message: `Default value must match type "${definition.type}".`,
        });
      }
      for (const [index, value] of (definition.enum ?? []).entries()) {
        if (!matchesSchemaType(value, definition.type)) {
          context.addIssue({
            code: 'custom',
            path: ['enum', index],
            message: `Enum value must match type "${definition.type}".`,
          });
        }
      }
    })
);

const httpRequestShape = () => ({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  url: z.string().optional(),
  baseUrl: z.string().optional(),
  path: z.string().optional(),
  query: z.record(z.string(), z.unknown()).optional(),
  headers: z.record(z.string(), z.unknown()).optional(),
  body: z.unknown().optional(),
  bodyType: z.enum(['json', 'form', 'text']).optional(),
  response: responseMappingSchema.optional(),
});

const assertUrlFields = (
  request: Pick<DeclarativeRequest, 'url' | 'baseUrl' | 'path'>,
  context: z.RefinementCtx
): void => {
  const { url, baseUrl, path } = request;
  const isValid =
    url !== undefined
      ? baseUrl === undefined && path === undefined
      : baseUrl !== undefined && path !== undefined;
  if (!isValid) {
    context.addIssue({
      code: 'custom',
      message: 'Provide either url or baseUrl with path.',
    });
  }
};

const assertPaginatedMethod = (
  { method, response }: Pick<DeclarativeRequest, 'method' | 'response'>,
  context: z.RefinementCtx
): void => {
  if (response?.paginate !== undefined && method !== 'GET') {
    context.addIssue({
      code: 'custom',
      path: ['response', 'paginate'],
      message: '"paginate" is only supported for GET requests.',
    });
  }
};

const httpRequestSchema = lazySchema(() =>
  z
    .object(httpRequestShape())
    .strict()
    .superRefine(assertUrlFields)
    .superRefine(assertPaginatedMethod)
);

const requestVariantSchema = lazySchema(() =>
  z
    .object({ ...httpRequestShape(), when: requestWhenSchema.optional() })
    .strict()
    .superRefine(assertUrlFields)
    .superRefine(assertPaginatedMethod)
);

const actionRequestSchema = lazySchema(() =>
  z.union([
    httpRequestSchema,
    z.array(requestVariantSchema).superRefine((variants, context) => {
      for (const message of validateRequestVariantList(variants)) {
        context.addIssue({ code: 'custom', message });
      }
    }),
  ])
);

const authTypeIdSchema = lazySchema(() => z.string().min(1).max(128));

const authTypeDefinitionSchema = lazySchema(() =>
  z
    .object({
      type: authTypeIdSchema,
      isRecommended: z.boolean().optional(),
      isLegacy: z.boolean().optional(),
      isExperimental: z.boolean().optional(),
      supportsSandbox: z.boolean().optional(),
      defaults: z.record(z.string(), z.unknown()),
      overrides: z
        .object({
          label: z.string().max(256).optional(),
          meta: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
        })
        .strict()
        .optional(),
      prefix: z.string().max(128).optional(),
    })
    .strict()
    .superRefine((authType, context) => {
      if (authType.prefix !== undefined) {
        context.addIssue({
          code: 'custom',
          path: ['prefix'],
          message:
            'auth.prefix is not supported. Auth values are applied by the auth type, not a prefix.',
        });
      }
    })
);

const connectorSpecAuthSchema = lazySchema(() =>
  z
    .object({
      types: z
        .array(z.union([authTypeIdSchema, authTypeDefinitionSchema]))
        .min(1)
        .max(16),
    })
    .strict()
);

type ParsedAuthTypeDef = z.infer<typeof authTypeDefinitionSchema>;

const assertSupportedAuthType = (typeId: string): void => {
  const spec = Object.values(authTypeSpecs).find((candidate) => candidate.id === typeId);
  if (!spec) {
    throw new DeclarativeConnectorSpecError(
      `Auth type "${typeId}" is not registered in this Kibana version.`
    );
  }
  if (getAuthModeForAuthTypeId(typeId) !== 'shared') {
    throw new DeclarativeConnectorSpecError(
      `Auth type "${typeId}" is not supported. Declarative connectors only accept shared auth types.`
    );
  }
  if (spec.usesRelayTransport) {
    throw new DeclarativeConnectorSpecError(
      `Auth type "${typeId}" is not supported. Declarative connectors cannot use relay transport.`
    );
  }
};

const toAuthTypeDef = (authType: string | ParsedAuthTypeDef): AuthTypeDef => {
  if (typeof authType === 'string') {
    return { type: authType, defaults: {} };
  }
  return {
    type: authType.type,
    defaults: authType.defaults,
    ...(authType.isRecommended !== undefined ? { isRecommended: authType.isRecommended } : {}),
    ...(authType.isLegacy !== undefined ? { isLegacy: authType.isLegacy } : {}),
    ...(authType.isExperimental !== undefined ? { isExperimental: authType.isExperimental } : {}),
    ...(authType.supportsSandbox !== undefined
      ? { supportsSandbox: authType.supportsSandbox }
      : {}),
    ...(authType.overrides !== undefined ? { overrides: authType.overrides } : {}),
  };
};

const normalizeAuth = (auth: { types: Array<string | ParsedAuthTypeDef> }): AuthTypeDef[] =>
  auth.types.map((authType) => {
    if (typeof authType !== 'string' && authType.prefix !== undefined) {
      throw new DeclarativeConnectorSpecError(
        'auth.prefix is not supported. Auth values are applied by the auth type, not a prefix.'
      );
    }
    return toAuthTypeDef(authType);
  });

const collectTemplatePaths = (value: unknown, found: string[] = []): string[] => {
  if (typeof value === 'string') {
    for (const token of tokenizeTemplate(value)) {
      if (token.kind === 'ref') {
        found.push(token.path);
      }
    }
    return found;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectTemplatePaths(item, found);
    }
    return found;
  }
  if (value !== null && typeof value === 'object') {
    for (const nested of Object.values(value)) {
      collectTemplatePaths(nested, found);
    }
  }
  return found;
};

const requestTemplateValue = (request: DeclarativeRequest): unknown => ({
  url: request.url,
  baseUrl: request.baseUrl,
  path: request.path,
  query: request.query,
  headers: request.headers,
  body: request.body,
});

const collectTemplateRoots = (request: DeclarativeRequest): string[] =>
  collectTemplatePaths(requestTemplateValue(request)).map(
    (templatePath) => templatePath.split('.')[0]
  );

const assertTemplateMarkersAreValid = (actionName: string, value: unknown): void => {
  if (typeof value === 'string') {
    try {
      tokenizeTemplate(value);
    } catch (error) {
      if (error instanceof TemplateFilterError && error.phase === 'syntax') {
        throw new DeclarativeConnectorSpecError(
          `Action "${actionName}" contains a malformed template placeholder. ${error.message}`
        );
      }
      throw error;
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      assertTemplateMarkersAreValid(actionName, item);
    }
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      if (key.includes('{{') || key.includes('}}')) {
        throw new DeclarativeConnectorSpecError(
          `Action "${actionName}" request keys cannot contain template markers.`
        );
      }
      assertTemplateMarkersAreValid(actionName, nested);
    }
  }
};

const assertTemplateRoots = (actionName: string, request: DeclarativeRequest): void => {
  assertTemplateMarkersAreValid(actionName, requestTemplateValue(request));
  assertConditionalValuesAreValid(actionName, requestTemplateValue(request), (message) => {
    throw new DeclarativeConnectorSpecError(message);
  });
  const templatePaths = collectTemplatePaths(requestTemplateValue(request));
  const roots = collectTemplateRoots(request);
  for (const [index, templatePath] of templatePaths.entries()) {
    const root = roots[index];
    const segments = templatePath.split('.').slice(1);
    if (!TEMPLATE_ROOTS.has(root as DeclarativeTemplateRoot)) {
      throw new DeclarativeConnectorSpecError(
        `Action "${actionName}" template "{{ ${templatePath} }}" may only read from input or config.`
      );
    }
    for (const segment of segments) {
      if (UNSAFE_PATH_SEGMENTS.has(segment)) {
        throw new DeclarativeConnectorSpecError(
          `Action "${actionName}" template "{{ ${templatePath} }}" contains unsafe path segment "${segment}".`
        );
      }
    }
  }
};

const assertRequestOrigin = (
  actionName: string,
  request: DeclarativeRequest,
  originConfig: OriginConfig
): void => {
  const error = getOriginError(request.url ?? request.baseUrl ?? '', originConfig);
  if (error !== undefined) {
    throw new DeclarativeConnectorSpecError(`Action "${actionName}": ${error}`);
  }
};

const connectorSpecSchema = lazySchema(() =>
  z
    .object({
      schemaVersion: z.number().int().min(1),
      id: z.string().regex(/^\.[a-z0-9_-]+$/),
      version: z
        .string({ error: VERSION_FORMAT_MESSAGE })
        .refine(isExactSpecVersion, VERSION_FORMAT_MESSAGE),
      metadata: z
        .object({
          displayName: z.string().min(1),
          icon: z
            .object({
              path: z.string().min(1).max(512),
              contentHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
            })
            .strict()
            .optional(),
          description: z.string().min(1),
          docsUrl: z.string().optional(),
          minimumLicense: z.enum(['basic', 'gold', 'platinum', 'enterprise']),
          isTechnicalPreview: z.boolean().optional(),
          supportedFeatureIds: z.array(featureIdSchema).min(1),
        })
        .strict(),
      config: jsonSchema,
      auth: connectorSpecAuthSchema,
      actions: z
        .record(
          z.string(),
          z
            .object({
              description: z.string().optional(),
              isTool: z.boolean().optional(),
              scope: z.enum(['read', 'write', 'destroy']).optional(),
              input: jsonSchema,
              request: actionRequestSchema,
            })
            .strict()
        )
        .refine((actions) => Object.keys(actions).length > 0, 'At least one action is required.'),
      test: z
        .object({
          description: z.string().optional(),
          request: httpRequestSchema,
        })
        .strict(),
    })
    .strict()
);

const formatIssues = (error: ZodError): string =>
  error.issues
    .map((issue) => `${issue.path.length > 0 ? issue.path.join('.') : '(root)'}: ${issue.message}`)
    .join(', ');

// An unquoted `version: 1.10` is a YAML float that loads as 1.1, so the version is read as written,
// following an alias (`version: *v`) to the scalar it points to.
const withVersionAsWritten = (document: Document, parsed: unknown): unknown => {
  const node = document.get('version', true);
  const versionNode = isAlias(node) ? node.resolve(document) : node;
  if (
    !isScalar(versionNode) ||
    versionNode.type !== Scalar.PLAIN ||
    versionNode.source === undefined ||
    parsed === null ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed)
  ) {
    return parsed;
  }
  return { ...parsed, version: versionNode.source };
};

/** Parses a YAML catalog contract into a declarative connector spec. */
export const parseDeclarativeConnectorSpec = (raw: string): DeclarativeConnectorSpec => {
  let parsed: unknown;
  try {
    const document = parseDocument(raw);
    const [firstError] = document.errors;
    if (firstError) {
      throw firstError;
    }
    parsed = withVersionAsWritten(document, document.toJS({ maxAliasCount: 100 }));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new DeclarativeConnectorSpecError(
      `Declarative connector definition is not valid YAML: ${detail}`
    );
  }

  try {
    assertSupportedSchemaVersion(parsed);
    const connector = connectorSpecSchema.parse(parsed);
    const authTypes = normalizeAuth(connector.auth);
    for (const authType of authTypes) {
      assertSupportedAuthType(authType.type);
    }
    if (connector.config.oneOf !== undefined || connector.config.anyOf !== undefined) {
      // The framework adds its own keys to the config schema, which a refined schema can't take.
      throw new DeclarativeConnectorSpecError(
        'Declarative connector config does not support "oneOf" or "anyOf".'
      );
    }
    const originConfig = getOriginConfig(connector.config);
    for (const [actionName, action] of Object.entries(connector.actions)) {
      const requests = getActionRequests(action);
      requests.forEach((request, index) => {
        const name = Array.isArray(action.request) ? `${actionName}.request[${index}]` : actionName;
        assertTemplateRoots(name, request);
        assertRequestOrigin(name, request, originConfig);
      });
      if (Array.isArray(action.request)) {
        action.request.forEach((variant, index) => {
          const [unknownPath] = findUnknownConditionPaths(variant.when, {
            input: action.input,
            config: connector.config,
          });
          if (unknownPath !== undefined) {
            throw new DeclarativeConnectorSpecError(
              `Action "${actionName}" request ${index} has a "when" on "${unknownPath}", which the ${
                unknownPath.startsWith('input.') ? 'action input' : 'connector config'
              } does not declare.`
            );
          }
        });
      }
    }
    assertTemplateRoots('test', connector.test.request);
    assertRequestOrigin('test', connector.test.request, originConfig);
    return {
      ...connector,
      auth: {
        types: authTypes,
      },
    };
  } catch (error) {
    if (error instanceof DeclarativeConnectorSpecError) {
      throw error;
    }
    if (error instanceof ZodError) {
      throw new DeclarativeConnectorSpecError(
        `Declarative connector definition is invalid: ${formatIssues(error)}`
      );
    }
    throw new DeclarativeConnectorSpecError(
      `Declarative connector definition is invalid: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
};
