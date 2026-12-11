/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A node of an event-based telemetry schema: a typed value, an object with properties, or an array. */
interface SchemaNode {
  readonly type?: string;
  readonly properties?: object;
  readonly items?: SchemaNode;
}

/** An event type and its schema, as registered with the analytics service. */
export interface TelemetryEvent {
  readonly eventType: string;
  readonly schema: object;
}

/** A runtime field definition of a data view. */
export interface RuntimeField {
  readonly type: string;
  readonly script: { readonly source: string };
}

export type RuntimeFieldMap = Readonly<Record<string, RuntimeField>>;

/** The data views store each Workflows property as `runtime_<property>`. */
export const RUNTIME_FIELD_PREFIX = 'runtime_';

/** The indices the data view must cover: the browser and server event-based telemetry. */
export const EXPECTED_INDICES: readonly string[] = ['ebt-kibana-browser', 'ebt-kibana-server'];

/** The conversion that each schema type uses. Booleans become the keywords "true" and "false". */
const SCHEMA_TYPES: Readonly<Record<string, string>> = {
  keyword: 'keyword',
  text: 'keyword',
  boolean: 'boolean',
  integer: 'long',
  long: 'long',
  short: 'long',
  byte: 'long',
  float: 'double',
  double: 'double',
  date: 'date',
};

interface Conversion {
  readonly type: string;
  readonly emit: string;
}

/** The runtime field type of each conversion, and the Painless that emits one value. */
const CONVERSIONS: Readonly<Record<string, Conversion>> = {
  keyword: { type: 'keyword', emit: 'emit(item.toString());' },
  boolean: { type: 'keyword', emit: 'emit(String.valueOf(item));' },
  long: {
    type: 'long',
    emit: 'if (item instanceof Number) { emit(((Number) item).longValue()); }',
  },
  double: {
    type: 'double',
    emit: 'if (item instanceof Number) { emit(((Number) item).doubleValue()); }',
  },
  date: {
    type: 'date',
    emit:
      'if (item instanceof Number) { emit(((Number) item).longValue()); } ' +
      'else { try { emit(java.time.Instant.parse(item.toString()).toEpochMilli()); } catch (Exception e) {} }',
  },
};

/**
 * The scripts read the event from `_source`, because `properties` is mapped as `flattened` in some
 * telemetry indices and as `object` in others. Arrays emit one value per item.
 */
const propertyField = (property: string, { type, emit }: Conversion): RuntimeField => ({
  type,
  script: {
    source: [
      "def props = params['_source']['properties'];",
      `if (props == null || props['${property}'] == null) { return; }`,
      `def value = props['${property}'];`,
      'for (def item : (value instanceof List ? value : [value])) {',
      `  if (item != null) { ${emit} }`,
      '}',
    ].join('\n'),
  },
});

/** Runtime fields computed from several properties. They replace a generated field of the same name. */
const COMPUTED_FIELDS: RuntimeFieldMap = {
  // workflowId is derived from the workflow name, so it repeats across clusters.
  // Delete events carry workflowIds, every other event workflowId.
  workflowKey: {
    type: 'keyword',
    script: {
      source: [
        "if (!doc.containsKey('context.cluster_uuid') || doc['context.cluster_uuid'].size() == 0) { return; }",
        "def props = params['_source']['properties'];",
        'if (props == null) { return; }',
        "def cluster = doc['context.cluster_uuid'].value;",
        "for (def property : ['workflowId', 'workflowIds']) {",
        '  def value = props[property];',
        '  if (value == null) { continue; }',
        "  for (def id : (value instanceof List ? value : [value])) { if (id != null) { emit(cluster + ':' + id); } }",
        '}',
      ].join('\n'),
    },
  },
  // 'install' is the old name of 'catalog' (renamed in elastic/kibana#307657).
  templateOrigin: {
    type: 'keyword',
    script: {
      source: [
        "def props = params['_source']['properties'];",
        "if (props == null || props['templateOrigin'] == null) { return; }",
        "def origin = props['templateOrigin'].toString();",
        "emit(origin == 'install' ? 'catalog' : origin);",
      ].join('\n'),
    },
  },
};

const isObject = (value: unknown): value is object => value !== null && typeof value === 'object';

interface InspectedNode {
  readonly child?: object;
  readonly type?: string;
}

const inspectArrayNode = ({ items }: SchemaNode): InspectedNode => {
  if (!isObject(items)) {
    return { type: 'array' };
  }
  if (items.type) {
    return { type: items.type === 'array' ? 'array' : String(items.type) };
  }
  if (isObject(items.properties)) {
    return { child: items.properties };
  }
  return { type: 'array' };
};

const inspectNode = (node: SchemaNode): InspectedNode => {
  if (!node.type) {
    return { child: node.properties ?? node };
  }
  if (node.type === 'array') {
    return inspectArrayNode(node);
  }
  return { type: String(node.type) };
};

/**
 * Flattens an event schema into its property paths and their schema types, with the rules of
 * Security's `build_ebt_data_view.ts`: nested objects and arrays of objects become dotted paths,
 * and arrays of primitives keep the item type.
 */
export const flattenSchema = (schema: object): Record<string, string> => {
  const result: Record<string, string> = {};
  const queue: Array<{ obj: object; prefix: string }> = [{ obj: schema, prefix: '' }];
  for (let next = queue.shift(); next; next = queue.shift()) {
    const { obj, prefix } = next;
    for (const [key, node] of Object.entries(obj)) {
      if (isObject(node)) {
        const { child, type } = inspectNode(node);
        if (child) {
          queue.push({ obj: child, prefix: `${prefix}${key}.` });
        }
        if (type) {
          result[`${prefix}${key}`] = type;
        }
      }
    }
  }
  return result;
};

export interface RuntimeFieldsResult {
  /** The runtime fields keyed by property name, in the order the properties first appear. */
  readonly fields: RuntimeFieldMap;
  /** Properties whose type differs between events. The first type is kept. */
  readonly conflicts: readonly string[];
  /** Properties left out: nested ones, and types a runtime field can't hold. */
  readonly skipped: readonly string[];
}

/** The runtime fields for the properties of every Workflows event (`workflows_*`). */
export const getRuntimeFields = (events: readonly TelemetryEvent[]): RuntimeFieldsResult => {
  const fields: Record<string, RuntimeField> = {};
  const conflicts: string[] = [];
  const skipped = new Set<string>();
  events
    .filter(({ eventType }) => eventType.startsWith('workflows_'))
    .forEach(({ eventType, schema }) => {
      Object.entries(flattenSchema(schema)).forEach(([property, schemaType]) => {
        const conversion = CONVERSIONS[SCHEMA_TYPES[schemaType]];
        const isNested = property.includes('.');
        if (!conversion || isNested) {
          skipped.add(`properties.${property} (${isNested ? 'nested' : schemaType})`);
        } else if (fields[property] && fields[property].type !== conversion.type) {
          conflicts.push(
            `${property}: ${fields[property].type} vs ${conversion.type} in ${eventType}`
          );
        } else {
          fields[property] = propertyField(property, conversion);
        }
      });
    });
  return { fields: { ...fields, ...COMPUTED_FIELDS }, conflicts, skipped: [...skipped] };
};

/**
 * Names the fields `runtime_<property>`, keeping only the requested properties when given.
 * Requested names may carry the `runtime_` prefix. Throws for a property no event has.
 */
export const selectRuntimeFields = (
  fields: RuntimeFieldMap,
  requested?: readonly string[]
): RuntimeFieldMap => {
  const properties = requested?.map((name) => name.trim().replace(/^runtime_/, ''));
  const missing = (properties ?? []).filter((property) => !fields[property]);
  if (missing.length) {
    throw new Error(`No Workflows event property named ${missing.join(', ')}`);
  }
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([property]) => !properties || properties.includes(property))
      .map(([property, field]) => [`${RUNTIME_FIELD_PREFIX}${property}`, field])
  );
};

export interface RuntimeFieldsDiff {
  /** The fields the data view doesn't have yet. */
  readonly toAdd: RuntimeFieldMap;
  /** Fields the data view has with another type. They are left as they are. */
  readonly typeMismatches: readonly string[];
}

/** Compares the fields with the data view's. Add-only: existing fields are never changed. */
export const diffRuntimeFields = (
  fields: RuntimeFieldMap,
  existing: Readonly<Record<string, { readonly type: string }>>
): RuntimeFieldsDiff => ({
  toAdd: Object.fromEntries(Object.entries(fields).filter(([name]) => !existing[name])),
  typeMismatches: Object.entries(fields)
    .filter(([name, { type }]) => existing[name] && existing[name].type !== type)
    .map(([name, { type }]) => `${name}: ${existing[name].type} on the data view, ${type} here`),
});

const toPattern = (pattern: string): RegExp => {
  const escaped = pattern
    .trim()
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
};

/** The expected indices that the data view's index pattern (its title) doesn't cover. */
export const getMissingIndices = (title: string): string[] =>
  EXPECTED_INDICES.filter(
    (index) => !title.split(',').some((pattern) => toPattern(pattern).test(index))
  );

/**
 * Dev Tools Console requests that add the fields, for clusters where you can't create an API key.
 * Console sends `kbn:` requests to the space it's open in, so the paths have no `/s/<space>`.
 */
export const toConsoleRequests = (fields: RuntimeFieldMap, dataViewId: string): string =>
  [
    `# Adds ${Object.keys(fields).length} runtime fields to the ${dataViewId} data view. Open Console in`,
    "# the data view's space, select the requests and run them. A 400 response saying the field",
    '# already exists means the data view had it: that request changed nothing.',
    ...Object.entries(fields).map(
      ([name, runtimeField]) =>
        `\nPOST kbn:/api/data_views/data_view/${dataViewId}/runtime_field\n${JSON.stringify(
          { name, runtimeField },
          null,
          2
        )}`
    ),
  ].join('\n');
