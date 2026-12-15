/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CatalogueChoiceGroup,
  CatalogueComponentDefinition,
  CatalogueComponentKind,
  CatalogueEnumOption,
  CatalogueFieldDefinition,
  CatalogueMetadata,
  CataloguePathOption,
  ComponentCatalogue,
} from '@kbn/streams-schema';

const KIND_HEADINGS: Record<CatalogueComponentKind, string> = {
  source: 'Sources',
  processor: 'Processors',
  destination: 'Destinations',
};

const KINDS: CatalogueComponentKind[] = ['source', 'processor', 'destination'];

const INDENT = '  ';

const optionValues = (options: CatalogueEnumOption[]): string =>
  options
    .filter(({ disabled }) => disabled !== true)
    .map(({ value }) => String(value))
    .join(' | ');

const describeType = (field: CatalogueFieldDefinition, metadata: CatalogueMetadata): string => {
  switch (field.type) {
    case 'string':
      return field.format ? `string, ${field.format}` : 'string';
    case 'enum': {
      const options = field.options ?? metadata.enum_sets[field.enum_set ?? '']?.options ?? [];
      return `one of ${optionValues(options)}`;
    }
    case 'literal':
      return field.literal_kinds ? `literal ${field.literal_kinds.join(' | ')}` : 'literal';
    case 'secret':
      return 'secret, written as { credential: <name> }';
    case 'path':
      return field.path_set ? `path, see paths "${field.path_set}"` : 'path';
    case 'component_reference':
      return `${field.multiple ? 'ids' : 'id'} of ${field.component_kinds.join(' or ')}`;
    case 'array':
      return `list of ${describeType(field.items, metadata)}`;
    case 'map':
      return `map of ${describeType(field.value_schema, metadata)}`;
    case 'object':
    case 'integer':
    case 'number':
    case 'boolean':
      return field.type;
  }
};

const describeConstraints = (field: CatalogueFieldDefinition): string[] => {
  const constraints: string[] = [];
  if (field.required) {
    constraints.push('required');
  }
  if (field.type === 'array') {
    if (field.min_items !== undefined) {
      constraints.push(`at least ${field.min_items}`);
    }
    if (field.max_items !== undefined) {
      constraints.push(`at most ${field.max_items}`);
    }
  }
  if (field.type === 'string' && field.pattern) {
    constraints.push(`pattern ${field.pattern}`);
  }
  if (field.telemetry_selection === 'configurable') {
    constraints.push('may be scoped with telemetry');
  }
  return constraints;
};

const describeChoiceGroup = ({ fields, min_selected: min }: CatalogueChoiceGroup): string =>
  `${min === 1 ? 'exactly one' : 'at most one'} of ${fields.join(', ')}`;

/** The fields an object or a list of objects is made of, when the field has any. */
const nestedFields = (
  field: CatalogueFieldDefinition
): { fields: CatalogueFieldDefinition[]; choiceGroups: CatalogueChoiceGroup[] } | undefined => {
  if (field.type === 'object') {
    return { fields: field.fields, choiceGroups: field.choice_groups ?? [] };
  }
  if (field.type === 'array') {
    return nestedFields(field.items);
  }
  if (field.type === 'map') {
    return nestedFields(field.value_schema);
  }
  return undefined;
};

const renderField = (
  field: CatalogueFieldDefinition,
  metadata: CatalogueMetadata,
  depth: number
): string[] => {
  const prefix = INDENT.repeat(depth);
  const details = [describeType(field, metadata), ...describeConstraints(field)].join('; ');
  const description = field.description ? `: ${field.description}` : '';
  const lines = [`${prefix}- ${field.name ?? 'item'} (${details})${description}`];
  const nested = nestedFields(field);
  if (nested) {
    for (const child of nested.fields) {
      lines.push(...renderField(child, metadata, depth + 1));
    }
    for (const group of nested.choiceGroups) {
      lines.push(`${prefix}${INDENT}set ${describeChoiceGroup(group)}`);
    }
  }
  return lines;
};

const renderDefinition = (
  definition: CatalogueComponentDefinition,
  metadata: CatalogueMetadata
): string[] => {
  const status = definition.status ? `, ${definition.status}` : '';
  const telemetry =
    definition.max_selected_telemetry !== undefined
      ? `${definition.supported_telemetry.join(', ')} (at most ${
          definition.max_selected_telemetry
        } at once)`
      : definition.supported_telemetry.join(', ');
  const lines = [
    `type: ${definition.type} (${definition.display_name}${status})`,
    ...(definition.description ? [`${INDENT}${definition.description}`] : []),
    `${INDENT}telemetry: ${telemetry}`,
  ];
  if (definition.fields.length === 0) {
    return [...lines, `${INDENT}config: none`];
  }
  return [
    ...lines,
    `${INDENT}config entries:`,
    ...definition.fields.flatMap((field) => renderField(field, metadata, 2)),
  ];
};

const renderPathOptions = (name: string, options: CataloguePathOption[]): string =>
  `${INDENT}${name}: ${[...new Set(options.map(({ path }) => path))].join(', ')}`;

const renderPathSets = (metadata: CatalogueMetadata): string[] =>
  Object.entries(metadata.path_sets).flatMap(([name, { contexts, locations }]) => [
    `paths "${name}"`,
    ...(Object.keys(locations).length > 0 ? [`${INDENT}by location (examples):`] : []),
    ...Object.entries(locations).map(([location, options]) =>
      renderPathOptions(`${INDENT}${location}`, options)
    ),
    ...(Object.keys(contexts).length > 0 ? [`${INDENT}by OTTL context:`] : []),
    ...Object.entries(contexts).map(([context, options]) =>
      renderPathOptions(`${INDENT}${context}`, options)
    ),
  ]);

/** The component catalogue as the plain-text reference the model designs a unit from. */
export const renderCatalogue = ({ definitions, metadata }: ComponentCatalogue): string => {
  const sections = KINDS.flatMap((kind) => {
    const ofKind = definitions.filter(
      (definition) => definition.kind === kind && definition.status !== 'deprecated'
    );
    return ofKind.length > 0
      ? [
          `## ${KIND_HEADINGS[kind]}`,
          ...ofKind.map((definition) => renderDefinition(definition, metadata).join('\n')),
        ]
      : [];
  });
  const paths = renderPathSets(metadata);
  return [...sections, ...(paths.length > 0 ? ['## Paths', paths.join('\n')] : [])].join('\n\n');
};
