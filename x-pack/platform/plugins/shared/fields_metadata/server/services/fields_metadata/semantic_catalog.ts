/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { EcsFlat, EcsVersion } from '@elastic/ecs';
import { parse } from 'yaml';
import { z } from '@kbn/zod';
import type {
  SemanticCatalogResponse,
  SemanticDefinition,
  SemanticUsage,
} from '../../../common/semantic_catalog';
import type { FieldsMetadataConfig } from '../../config';
import otelRegistry from './otel_registry.json';

const attributeSchema = z.lazy(() => z.object({ key: z.string() }).passthrough());
const referenceSchema = z.lazy(() =>
  z.union([
    z
      .number()
      .int()
      .nonnegative()
      .transform((base) => ({ base })),
    z.object({
      base: z.number().int().nonnegative(),
      requirement_level: z.unknown().optional(),
    }),
  ])
);
const registrySchema = z.lazy(() =>
  z
    .object({
      file_format: z.literal('resolved/2.0'),
      schema_url: z.string().min(1),
      attribute_catalog: z.array(attributeSchema),
      registry: z
        .object({
          attributes: z.array(z.number().int().nonnegative()).optional(),
          attribute_groups: z.array(z.record(z.string(), z.unknown())).optional(),
          spans: z.array(z.record(z.string(), z.unknown())).optional(),
          metrics: z.array(z.record(z.string(), z.unknown())).optional(),
          events: z.array(z.record(z.string(), z.unknown())).optional(),
          entities: z.array(z.record(z.string(), z.unknown())).optional(),
        })
        .passthrough(),
    })
    .passthrough()
);

type Registry = z.infer<typeof registrySchema>;
type Attribute = z.infer<typeof attributeSchema>;

const ecsAttributeType = (type: string | undefined): string => {
  switch (type) {
    case 'keyword':
    case 'constant_keyword':
    case 'wildcard':
    case 'match_only_text':
    case 'date':
    case 'ip':
      return 'string';
    case 'integer':
    case 'long':
      return 'int';
    case 'float':
    case 'scaled_float':
    case 'double':
      return 'double';
    case 'boolean':
      return 'boolean';
    default:
      return 'any';
  }
};

const ecsRegistry = (): Registry => {
  const attributes: Attribute[] = Object.entries(EcsFlat).map(([name, field]) => ({
    key: name,
    type: ecsAttributeType(field.type),
    brief: field.description,
    annotations: { elastic: { ecs: field } },
  }));
  return {
    file_format: 'resolved/2.0',
    schema_url: 'https://www.elastic.co/guide/en/ecs/current/ecs-reference.html',
    attribute_catalog: attributes,
    registry: { attributes: attributes.map((_, index) => index) },
  };
};

export class SemanticCatalog {
  private readonly fields = new Map<string, SemanticDefinition[]>();

  constructor(configured: FieldsMetadataConfig['semanticRegistries'] = []) {
    const ids = new Set(['ecs', 'otel']);
    this.addRegistry('ecs', ecsRegistry(), EcsVersion);
    this.addRegistry('otel', registrySchema.parse(otelRegistry));
    for (const { id, path } of configured) {
      if (ids.has(id)) {
        throw new Error(`Duplicate semantic registry id: ${id}`);
      }
      ids.add(id);
      try {
        this.addRegistry(id, registrySchema.parse(parse(readFileSync(path, 'utf8'))));
      } catch (error) {
        throw new Error(`Failed to load semantic registry "${id}" from "${path}"`, {
          cause: error,
        });
      }
    }
  }

  public find(fieldNames: string[]): SemanticCatalogResponse {
    return {
      definitions: [...new Set(fieldNames)].flatMap((name) => this.fields.get(name) ?? []),
    };
  }

  private addRegistry(registryId: string, registry: Registry, registryVersion?: string) {
    const { attribute_catalog: attributes, schema_url: schemaUrl } = registry;
    const usages = new Map<number, SemanticUsage[]>();
    const getAttribute = (index: number) => {
      const attribute = attributes[index];
      if (!attribute) {
        throw new Error(`Registry "${registryId}" references missing attribute ${index}`);
      }
      return attribute;
    };

    for (const kind of ['attribute_groups', 'spans', 'metrics', 'events', 'entities'] as const) {
      for (const item of registry.registry[kind] ?? []) {
        const name = [item.name, item.type, item.id].find((value) => typeof value === 'string');
        if (typeof name !== 'string') {
          throw new Error(`Registry "${registryId}" has a ${kind} entry without a name or type`);
        }
        for (const role of ['attributes', 'identity', 'description'] as const) {
          const references = item[role];
          if (references === undefined) continue;
          if (!Array.isArray(references)) {
            throw new Error(
              `Registry "${registryId}" has invalid ${role} references in ${kind} "${name}"`
            );
          }
          for (const reference of references) {
            const parsed = referenceSchema.parse(reference);
            getAttribute(parsed.base);
            const usage: SemanticUsage = { kind, name, role };
            if ('requirement_level' in parsed) usage.requirementLevel = parsed.requirement_level;
            usages.set(parsed.base, [...(usages.get(parsed.base) ?? []), usage]);
          }
        }
        if (kind === 'metrics' && typeof item.name === 'string') {
          this.add({
            registryId,
            registryVersion,
            schemaUrl,
            name: item.name,
            kind: 'metric',
            definition: item,
            usages: [],
          });
        }
      }
    }

    const included = new Set([...(registry.registry.attributes ?? []), ...usages.keys()]);
    for (const index of included) {
      const attribute = getAttribute(index);
      this.add({
        registryId,
        registryVersion,
        schemaUrl,
        name: attribute.key,
        kind: 'attribute',
        definition: attribute,
        usages: usages.get(index) ?? [],
      });
    }
  }

  private add(definition: SemanticDefinition) {
    this.fields.set(definition.name, [...(this.fields.get(definition.name) ?? []), definition]);
  }
}
