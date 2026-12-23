/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { ConnectorContractUnion, WorkflowYaml } from '@kbn/workflows';
import {
  extractSchemaPropertyPaths,
  getBuiltInStepDefinition,
  getTriggerName,
  isFormTrigger,
  WorkflowDataContextSchema,
  WorkflowExecutionContextSchema,
} from '@kbn/workflows';
import { unwrapSchema } from '@kbn/workflows/common/utils/zod';
import { buildFieldsZodValidator } from '@kbn/workflows/spec/lib/build_fields_zod_validator';
import {
  extractNormalizedInputsFromYaml,
  normalizeFieldsToJsonSchema,
} from '@kbn/workflows/spec/lib/field_conversion';
import type { WorkflowContextRegistry } from '@kbn/workflows-yaml';
import { buildEventSchemaFromTriggers } from '@kbn/workflows-yaml';
import { z } from '@kbn/zod/v4';
import {
  getAllDocumentOrderSteps,
  getDocumentOrderPredecessors,
  type PrecedingStepRef,
} from './get_document_order_predecessors';
import { appendPathSegment } from './reference_path';

export type DataReferenceGroupId = 'triggers' | 'steps' | 'context' | 'stepContext';

/**
 * Scope entries the step runs in (`foreach`, `while`, `variables`, and `item` / `index` for
 * Map Collection), keyed by their context name. See `getStepScope`.
 */
export type StepScopeSchemas = Readonly<Record<string, z.ZodType>>;

/**
 * What the validation resolver says a step can read (see `getStepScope`). Without `steps` the
 * picker falls back to the static output schemas, for a workflow that has no graph to ask.
 */
export interface StepScope {
  /** The loop and variable scope around the step. */
  readonly schemas?: StepScopeSchemas;
  /** The entry of every step it can read, by step name: its output, or the state of a loop. */
  readonly steps?: Readonly<Record<string, z.ZodType>>;
  /** The workflow inputs. */
  readonly inputs?: z.ZodType;
}

export interface DataReferenceItem {
  /** Liquid path without braces, e.g. `steps.a.output.status`. */
  readonly path: string;
  /**
   * Primary label. Entities use the trigger/step name; leaves use the
   * trailing path segment (shown in code font).
   */
  readonly label: string;
  /**
   * Second line — only when it adds information the first line lacks:
   * distinct step action type, or a constant's value. Never a path echo.
   */
  readonly subtitle?: string;
  /** Display type badge (`string`, `number`, `object`, …). */
  readonly typeLabel: string;
  /** When true, row drills into `children` instead of inserting. */
  readonly drillable: boolean;
  /**
   * Named trigger/step entity — chip icon, not insertable or draggable.
   * Nested objects are drillable leaves (`isEntity` unset).
   */
  readonly isEntity?: boolean;
  /** Step/trigger type for the entity chip (`StepIcon`). */
  readonly iconStepType?: string;
  /** Step name, set on step entities only — keys run data (`useStepOutputSamples`). */
  readonly stepName?: string;
  readonly children?: readonly DataReferenceItem[];
  /** Search-result origin, e.g. `Trigger · Alert` / `Step · first`. */
  readonly originLabel: string;
  /** Plain-language note (schema-less step outputs) — tooltip only, not a row line. */
  readonly note?: string;
}

export interface DataReferenceGroup {
  readonly id: DataReferenceGroupId;
  readonly title: string;
  /** Keyboard-accessible info-icon tooltip on the group header. */
  readonly description: string;
  /** Optional leading icon on the group header. */
  readonly iconType?: string;
  readonly items: readonly DataReferenceItem[];
  /** Shown when `items` is empty (Steps on the first step). */
  readonly emptyMessage?: string;
}

export interface DataReferenceCatalog {
  readonly groups: readonly DataReferenceGroup[];
}

export const isDataReferenceEntity = (item: DataReferenceItem): boolean => Boolean(item.isEntity);

/** Leaves and opaque objects insert; entities and intermediate objects drill only. */
export const isDataReferenceInsertable = (item: DataReferenceItem): boolean =>
  !item.isEntity && !(item.drillable && Boolean(item.children?.length));

/** Rows that expand/collapse in the field-editor accordion tree. */
export const isDataReferenceExpandable = (item: DataReferenceItem): boolean =>
  Boolean(item.children?.length);

/**
 * Drag payload for the field editor. Only insertable leaves get a grip —
 * trigger/step entities and expandable object parents (e.g. `workflow`) are
 * navigation/toggle only.
 */
export const isDataReferenceDraggable = (item: DataReferenceItem): boolean =>
  isDataReferenceInsertable(item);

/** Lowercase alphanumerics only — used to decide if a step type adds a second line. */
const normalizeLabelKey = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Show the action type under the step name only when it isn't already implied
 * by the name (`if_step` / "If" → hide; `SendHashtoVT` / "Scan File Hash" → show).
 */
const stepTypeSubtitleFor = (stepName: string, typeLabel: string): string | undefined => {
  const nameKey = normalizeLabelKey(stepName);
  const typeKey = normalizeLabelKey(typeLabel);
  if (!typeKey || nameKey === typeKey) return undefined;
  // Type is a short category token already present in the instance name.
  if (nameKey.includes(typeKey) || typeKey.includes(nameKey)) return undefined;
  return typeLabel;
};

const resolveStepTypeLabel = (
  stepType: string,
  connectors: readonly ConnectorContractUnion[]
): string => {
  const builtIn = getBuiltInStepDefinition(stepType);
  if (builtIn?.label) return builtIn.label;
  const connector = connectors.find((c) => c.type === stepType) as
    | (ConnectorContractUnion & { summary?: string | null; displayName?: string })
    | undefined;
  return connector?.summary || connector?.displayName || stepType;
};

const isOpaqueSchema = (schema: z.ZodType): boolean => {
  const inner = unwrapSchema(schema);
  if (inner instanceof z.ZodUnknown || inner instanceof z.ZodAny) return true;
  if (inner instanceof z.ZodObject && Object.keys(inner.shape as object).length === 0) return true;
  return false;
};

const resolveOutputSchema = (
  stepType: string,
  connectors: readonly ConnectorContractUnion[]
): z.ZodType => {
  const builtIn = getBuiltInStepDefinition(stepType);
  if (builtIn?.outputSchema) {
    return builtIn.outputSchema as z.ZodType;
  }
  const connector = connectors.find((c) => c.type === stepType);
  if (connector?.outputSchema) {
    return connector.outputSchema as z.ZodType;
  }
  // Many actions declare no output schema.
  return z.unknown();
};

const formatConstValue = (value: unknown): string => {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

/** Leaf / nested object row — primary label is the trailing segment (matches
 * Outputs tab names like `errors`); Liquid `path` stays fully qualified. */
const pathLeafItem = ({
  path,
  label,
  typeLabel,
  originLabel,
  drillable = false,
  children,
  subtitle,
  note,
}: {
  path: string;
  /** The key the row stands for; read off the path when it is a plain one. */
  label?: string;
  typeLabel: string;
  originLabel: string;
  drillable?: boolean;
  children?: readonly DataReferenceItem[];
  subtitle?: string;
  note?: string;
}): DataReferenceItem => {
  const segment = path.includes('.') ? path.slice(path.lastIndexOf('.') + 1) : path;
  return {
    path,
    label: label ?? segment,
    typeLabel,
    drillable,
    originLabel,
    ...(subtitle !== undefined ? { subtitle } : {}),
    ...(note !== undefined ? { note } : {}),
    ...(children !== undefined ? { children } : {}),
  };
};

/** The object a schema describes, looking through optional wrappers and unions (`object | unknown`). */
const findObjectSchema = (schema: z.ZodType): z.ZodObject | undefined => {
  const inner = unwrapSchema(schema);
  if (inner instanceof z.ZodObject) return inner;
  if (inner instanceof z.ZodUnion) {
    for (const option of inner.options) {
      const found = findObjectSchema(option as z.ZodType);
      if (found) return found;
    }
  }
  return undefined;
};

/** The element object of a list of objects, looking through optional wrappers. */
const getArrayElementObject = (schema: z.ZodType): z.ZodObject | undefined => {
  const inner = unwrapSchema(schema);
  if (!(inner instanceof z.ZodArray)) return undefined;
  const element = findObjectSchema(inner.element as z.ZodType);
  return element && Object.keys(element.shape).length > 0 ? element : undefined;
};

/** The keys from the schema root to a list of objects, and the object its elements are. */
interface ArrayElementObject {
  readonly segments: readonly string[];
  readonly element: z.ZodObject;
}

/** Identifies a path by its keys, which a dotted string cannot (`host.name` is one key or two). */
const segmentsKey = (segments: readonly string[]): string => JSON.stringify(segments);

/**
 * Keys → element object, for every list of objects reachable through plain object properties. An object
 * that holds itself (an Elasticsearch error has a `caused_by` that is an error) is not entered a second time.
 */
const collectArrayElementObjects = (
  schema: z.ZodType,
  prefix: readonly string[] = [],
  found = new Map<string, ArrayElementObject>(),
  ancestors = new Set<z.ZodObject>()
): Map<string, ArrayElementObject> => {
  const inner = unwrapSchema(schema);
  if (!(inner instanceof z.ZodObject) || ancestors.has(inner)) return found;
  ancestors.add(inner);
  for (const [key, property] of Object.entries(inner.shape as Record<string, z.ZodType>)) {
    const segments = [...prefix, key];
    const element = getArrayElementObject(property);
    if (element) found.set(segmentsKey(segments), { segments, element });
    else collectArrayElementObjects(property, segments, found, ancestors);
  }
  ancestors.delete(inner);
  return found;
};

/**
 * A list of objects: insertable as a whole, with the element fields under its first element. `expanding` holds
 * the element objects that are being listed above this one: a list of the object that contains it (an error with
 * `root_cause: error[]`) is offered as a value, and its elements are not listed again.
 */
const arrayItem = (
  path: string,
  element: z.ZodObject,
  originLabel: string,
  label?: string,
  expanding: ReadonlySet<z.ZodObject> = new Set()
): DataReferenceItem => {
  const children = expanding.has(element)
    ? []
    : schemaToItems(element, `${path}[0]`, originLabel, new Set([...expanding, element]));
  return pathLeafItem({
    path,
    label,
    typeLabel: 'array',
    originLabel,
    ...(children.length > 0 ? { children } : {}),
  });
};

const schemaToItems = (
  schema: z.ZodType,
  pathPrefix: string,
  originLabel: string,
  expanding: ReadonlySet<z.ZodObject> = new Set()
): DataReferenceItem[] => {
  if (isOpaqueSchema(schema)) {
    return [
      pathLeafItem({
        path: pathPrefix,
        typeLabel: 'unknown',
        originLabel,
      }),
    ];
  }

  // A list of objects is one insertable value; its element fields hang under `[0]`.
  const rootElement = getArrayElementObject(schema);
  if (rootElement) {
    return [arrayItem(pathPrefix, rootElement, originLabel, undefined, expanding)];
  }
  const arrayElements = collectArrayElementObjects(schema);
  const isInsideArray = (segments: readonly string[]) =>
    [...arrayElements.values()].some(
      (array) =>
        segments.length > array.segments.length &&
        array.segments.every((segment, index) => segments[index] === segment)
    );
  const extracted = extractSchemaPropertyPaths(schema, {
    includeMetadata: true,
    includeSegments: true,
  })
    .filter(({ segments = [] }) => !isInsideArray(segments))
    .map(({ segments = [], displayType, type }) => ({ segments, displayType, type }));
  const entries = [
    ...extracted,
    ...[...arrayElements.values()].map(({ segments }) => ({
      segments,
      displayType: 'array',
      type: 'array',
    })),
  ];
  if (entries.length === 0) {
    return [
      pathLeafItem({
        path: pathPrefix,
        typeLabel: 'unknown',
        originLabel,
      }),
    ];
  }

  interface Mutable {
    /** The Liquid path; a key that is not a plain identifier is written as `["key"]`. */
    path: string;
    /** The keys from the schema root, as `arrayElements` is keyed. */
    schemaPath: string;
    key: string;
    typeLabel: string;
    children: Map<string, Mutable>;
  }
  const rootChildren = new Map<string, Mutable>();

  for (const entry of entries) {
    const { segments } = entry;
    let cursor = rootChildren;
    let built = pathPrefix;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      built = appendPathSegment(built, seg);
      let node = cursor.get(seg);
      if (!node) {
        node = {
          path: built,
          schemaPath: segmentsKey(segments.slice(0, i + 1)),
          key: seg,
          typeLabel:
            i === segments.length - 1 ? (entry.displayType ?? String(entry.type)) : 'object',
          children: new Map(),
        };
        cursor.set(seg, node);
      } else if (i === segments.length - 1) {
        node.typeLabel = entry.displayType ?? String(entry.type);
      }
      cursor = node.children;
    }
  }

  const toItems = (map: Map<string, Mutable>): DataReferenceItem[] =>
    Array.from(map.values()).map((node) => {
      const array = arrayElements.get(node.schemaPath);
      if (array) return arrayItem(node.path, array.element, originLabel, node.key, expanding);
      const kids = toItems(node.children);
      return pathLeafItem({
        path: node.path,
        label: node.key,
        typeLabel: kids.length > 0 ? 'object' : node.typeLabel,
        originLabel,
        drillable: kids.length > 0,
        ...(kids.length > 0 ? { children: kids } : {}),
      });
    });

  return toItems(rootChildren);
};

const buildManualInputsSchema = (definition: WorkflowYaml): z.ZodType => {
  const inputs = extractNormalizedInputsFromYaml(definition);
  const normalized = normalizeFieldsToJsonSchema(inputs);
  return buildFieldsZodValidator(normalized);
};

/** Per-trigger event schema, merged the way validation and autocomplete merge it. */
const buildEventSchemaForTrigger = (
  registry: WorkflowContextRegistry,
  trigger: { type?: string },
  manualInputsSchema: z.ZodType
): z.ZodType =>
  buildEventSchemaFromTriggers(
    registry,
    [trigger],
    manualInputsSchema as z.ZodType<Record<string, unknown>>
  );

/**
 * What a trigger exposes: its `event`, and for a form trigger the submitted fields under `form.inputs`.
 * Validation types form submissions there, apart from `inputs` and `event`, because form visitors are
 * not trusted.
 */
const buildTriggerItems = (
  registry: WorkflowContextRegistry,
  trigger: { type?: string },
  manualInputsSchema: z.ZodType,
  originLabel: string
): DataReferenceItem[] => {
  const eventSchema = buildEventSchemaForTrigger(registry, trigger, manualInputsSchema);
  const eventItems = schemaToItems(unwrapSchema(eventSchema) as z.ZodType, 'event', originLabel);
  if (!isFormTrigger(trigger)) return eventItems;
  const formSchema = z.object({ inputs: buildFieldsZodValidator(trigger.inputs) });
  return [...eventItems, ...schemaToItems(formSchema, 'form', originLabel)];
};

const buildTriggerGroup = (
  registry: WorkflowContextRegistry,
  definition: WorkflowYaml
): DataReferenceGroup => {
  const triggers = definition.triggers ?? [];
  const manualInputsSchema = buildManualInputsSchema(definition);
  const plural = triggers.length > 1;

  const title = plural
    ? i18n.translate('workflows.dataReferencePicker.triggersPlural', {
        defaultMessage: 'Triggers',
      })
    : i18n.translate('workflows.dataReferencePicker.triggerEvent', {
        defaultMessage: 'Trigger event',
      });

  const description = plural
    ? i18n.translate('workflows.dataReferencePicker.triggersPluralDescription', {
        defaultMessage:
          "Data from this workflow's triggers. Each trigger exposes different fields — values from one are undefined on runs started by another.",
      })
    : i18n.translate('workflows.dataReferencePicker.triggerEventDescription', {
        defaultMessage: "Data from this workflow's trigger.",
      });

  if (triggers.length === 0) {
    return { id: 'triggers', title, description, items: [] };
  }

  if (!plural) {
    const trigger = triggers[0];
    const type = trigger.type ?? 'manual';
    const originLabel = i18n.translate('workflows.dataReferencePicker.originTrigger', {
      defaultMessage: 'Trigger · {name}',
      values: { name: getTriggerName(type) },
    });
    return {
      id: 'triggers',
      title,
      description,
      items: buildTriggerItems(registry, trigger, manualInputsSchema, originLabel),
    };
  }

  const items: DataReferenceItem[] = triggers.map((trigger, index) => {
    const type = trigger.type ?? 'manual';
    const name = getTriggerName(type);
    const originLabel = i18n.translate('workflows.dataReferencePicker.originTrigger', {
      defaultMessage: 'Trigger · {name}',
      values: { name },
    });
    const children = buildTriggerItems(registry, trigger, manualInputsSchema, originLabel);
    // Distinct path key when two triggers share a type (not a Liquid path).
    const entityPath = `__trigger_${index}_${type}`;
    return {
      path: entityPath,
      label: name,
      typeLabel: 'object',
      drillable: true,
      isEntity: true,
      iconStepType: `trigger_${type}`,
      originLabel,
      children,
    };
  });

  return {
    id: 'triggers',
    title,
    description,
    items,
  };
};

/**
 * Where a step's data sits and what shape it has. A step has an `output`; a loop step has no
 * `output` and is read as the loop state (`items`, `total`, …), as validation types it.
 */
const resolveStepEntry = (
  stepName: string,
  entry: z.ZodType
): { readonly path: string; readonly schema: z.ZodType; readonly isLoopState: boolean } => {
  const base = appendPathSegment('steps', stepName);
  const inner = unwrapSchema(entry);
  if (inner instanceof z.ZodObject && 'output' in (inner.shape as object)) {
    return {
      path: `${base}.output`,
      schema: (inner.shape as Record<string, z.ZodType>).output,
      isLoopState: false,
    };
  }
  return { path: base, schema: entry, isLoopState: true };
};

const buildStepEntities = (
  predecessors: readonly PrecedingStepRef[],
  connectors: readonly ConnectorContractUnion[],
  resolvedSteps?: StepScope['steps']
): DataReferenceItem[] => {
  const opaqueNote = i18n.translate('workflows.dataReferencePicker.opaqueStepOutputNote', {
    defaultMessage:
      'This action does not declare output fields yet. Insert the whole output object.',
  });

  return predecessors.flatMap((step) => {
    // With the resolver's answer, a step it does not know cannot be read from here.
    const resolved = resolvedSteps ? resolvedSteps[step.name] : undefined;
    if (resolvedSteps && !resolved) return [];
    const {
      path: outputPath,
      schema: outputSchema,
      isLoopState,
    } = resolved
      ? resolveStepEntry(step.name, resolved)
      : {
          path: `${appendPathSegment('steps', step.name)}.output`,
          schema: resolveOutputSchema(step.type, connectors),
          isLoopState: false,
        };
    const typeLabel = resolveStepTypeLabel(step.type, connectors);
    const originLabel = i18n.translate('workflows.dataReferencePicker.originStep', {
      defaultMessage: 'Step · {name}',
      values: { name: step.name },
    });

    let children: DataReferenceItem[];
    if (isOpaqueSchema(outputSchema)) {
      // An action without a declared output shape is offered as one opaque, insertable object.
      children = [
        pathLeafItem({
          path: outputPath,
          typeLabel: 'unknown',
          originLabel,
          note: opaqueNote,
        }),
      ];
    } else {
      children = schemaToItems(outputSchema, outputPath, originLabel);
      if (
        children.length === 1 &&
        children[0].path === outputPath &&
        !children[0].drillable &&
        !children[0].children
      ) {
        children = [{ ...children[0], note: opaqueNote }];
      }
    }

    const typeSubtitle = stepTypeSubtitleFor(step.name, typeLabel);
    return [
      {
        path: outputPath,
        label: step.name,
        ...(typeSubtitle !== undefined ? { subtitle: typeSubtitle } : {}),
        typeLabel: 'object',
        drillable: true,
        isEntity: true,
        iconStepType: step.type,
        // A loop's state is not what a run records as the step's output, so no sample is read for it.
        ...(isLoopState ? {} : { stepName: step.name }),
        originLabel,
        children,
      },
    ];
  });
};

const buildConstItems = (
  definition: WorkflowYaml | undefined,
  originLabel: string
): DataReferenceItem[] => {
  const items: DataReferenceItem[] = [];
  for (const [key, value] of Object.entries(definition?.consts ?? {})) {
    items.push(
      pathLeafItem({
        path: appendPathSegment('consts', key),
        label: key,
        typeLabel: sampleTypeLabel(value),
        originLabel,
        subtitle: formatConstValue(value),
      })
    );
  }
  return items;
};

/** The `inputs` row, when the workflow declares inputs: `{{ inputs.x }}` is how they are read. */
const buildInputsItem = (
  definition: WorkflowYaml | undefined,
  inputsSchema: z.ZodType | undefined,
  originLabel: string
): DataReferenceItem | undefined => {
  const schema = inputsSchema ?? (definition ? buildManualInputsSchema(definition) : undefined);
  if (!schema || isOpaqueSchema(schema)) return undefined;
  const children = schemaToItems(schema, 'inputs', originLabel);
  const declaresFields = children.some((child) => child.path !== 'inputs');
  if (!declaresFields) return undefined;
  return pathLeafItem({
    path: 'inputs',
    typeLabel: 'object',
    originLabel,
    drillable: true,
    children,
  });
};

const buildContextGroup = (
  definition: WorkflowYaml | undefined,
  inputsSchema?: z.ZodType
): DataReferenceGroup => {
  const originContext = i18n.translate('workflows.dataReferencePicker.originContext', {
    defaultMessage: 'Workflow context',
  });
  const items: DataReferenceItem[] = [];

  const constChildren = buildConstItems(definition, originContext);
  if (constChildren.length > 0) {
    items.push(
      pathLeafItem({
        path: 'consts',
        typeLabel: 'object',
        originLabel: originContext,
        drillable: true,
        children: constChildren,
      })
    );
  }

  const inputsItem = buildInputsItem(definition, inputsSchema, originContext);
  if (inputsItem) items.push(inputsItem);

  const workflowChildren = schemaToItems(WorkflowDataContextSchema, 'workflow', originContext);
  items.push(
    pathLeafItem({
      path: 'workflow',
      typeLabel: 'object',
      originLabel: originContext,
      drillable: workflowChildren.length > 0,
      ...(workflowChildren.length > 0 ? { children: workflowChildren } : {}),
    })
  );

  const executionChildren = schemaToItems(
    WorkflowExecutionContextSchema,
    'execution',
    originContext
  );
  items.push(
    pathLeafItem({
      path: 'execution',
      typeLabel: 'object',
      originLabel: originContext,
      drillable: executionChildren.length > 0,
      ...(executionChildren.length > 0 ? { children: executionChildren } : {}),
    })
  );

  items.push(
    pathLeafItem({
      path: 'kibanaUrl',
      typeLabel: 'string',
      originLabel: originContext,
    }),
    pathLeafItem({
      path: 'now',
      typeLabel: 'date',
      originLabel: originContext,
    })
  );

  return {
    id: 'context',
    title: i18n.translate('workflows.dataReferencePicker.workflowContext', {
      defaultMessage: 'Workflow context',
    }),
    description: i18n.translate('workflows.dataReferencePicker.workflowContextDescription', {
      defaultMessage:
        'Constants, execution metadata, and Kibana URLs available across this workflow.',
    }),
    items,
  };
};

const leafTypeLabel = (schema: z.ZodType): string => {
  if (unwrapSchema(schema) instanceof z.ZodObject) return 'object';
  const entry = extractSchemaPropertyPaths(z.object({ value: schema }), {
    includeMetadata: true,
  }).find(({ path }) => path === 'value');
  return entry ? (entry.displayType ?? String(entry.type)) : 'unknown';
};

/**
 * One entry of the step scope. Only a loop item lists its object members (`drillMembers`), so
 * `foreach.item._id` is reachable; every other entry stays a flat row with its type.
 */
const stepScopeItem = ({
  path,
  schema,
  originLabel,
  drillMembers,
}: {
  path: string;
  schema: z.ZodType;
  originLabel: string;
  drillMembers: boolean;
}): DataReferenceItem => {
  const members = drillMembers ? findObjectSchema(schema) : undefined;
  const children =
    members && Object.keys(members.shape).length > 0
      ? schemaToItems(members, path, originLabel)
      : [];
  return pathLeafItem({
    path,
    typeLabel: children.length > 0 ? 'object' : leafTypeLabel(schema),
    originLabel,
    drillable: children.length > 0,
    ...(children.length > 0 ? { children } : {}),
  });
};

const buildStepContextGroup = (stepScope: StepScopeSchemas): DataReferenceGroup => {
  const originLabel = i18n.translate('workflows.dataReferencePicker.originStepContext', {
    defaultMessage: 'Step context',
  });
  const items = Object.entries(stepScope).flatMap(([key, schema]): DataReferenceItem[] => {
    const container = unwrapSchema(schema);
    if (!(container instanceof z.ZodObject) || key === 'item') {
      return [stepScopeItem({ path: key, schema, originLabel, drillMembers: key === 'item' })];
    }
    const children = Object.entries(container.shape).map(([name, entry]) =>
      stepScopeItem({
        path: appendPathSegment(key, name),
        schema: entry as z.ZodType,
        originLabel,
        drillMembers: key === 'foreach' && name === 'item',
      })
    );
    return children.length > 0
      ? [pathLeafItem({ path: key, typeLabel: 'object', originLabel, drillable: true, children })]
      : [];
  });

  return {
    id: 'stepContext',
    title: i18n.translate('workflows.dataReferencePicker.stepContext', {
      defaultMessage: 'Step context',
    }),
    description: i18n.translate('workflows.dataReferencePicker.stepContextDescription', {
      defaultMessage:
        'Data from the loop this step runs in, and variables set before it: the current item, its position, and your variables.',
    }),
    items,
  };
};

/**
 * Builds the on-demand data-reference catalog for the step config panel and
 * field-editor tree. Every entry resolves from the edited workflow document.
 *
 * `stepsScope`:
 * - `predecessors` (default) — only steps before `currentStepName`
 * - `allSteps` — every step (for workflow outputs evaluated after the run)
 *
 * `stepScope` adds a "Step context" group first, only when the step has scope entries.
 */
export const buildDataReferenceCatalog = ({
  registry,
  definition,
  currentStepName,
  connectors,
  stepsScope = 'predecessors',
  stepScope,
}: {
  /** Resolves the event fields of registered (custom) triggers. */
  registry: WorkflowContextRegistry;
  definition: WorkflowYaml | undefined;
  currentStepName: string;
  connectors: readonly ConnectorContractUnion[];
  readonly stepsScope?: 'predecessors' | 'allSteps';
  readonly stepScope?: StepScope;
}): DataReferenceCatalog => {
  const groups: DataReferenceGroup[] = [];

  const stepContextGroup = stepScope?.schemas
    ? buildStepContextGroup(stepScope.schemas)
    : undefined;
  if (stepContextGroup && stepContextGroup.items.length > 0) groups.push(stepContextGroup);

  if (definition) {
    groups.push(buildTriggerGroup(registry, definition));
  } else {
    groups.push({
      id: 'triggers',
      title: i18n.translate('workflows.dataReferencePicker.triggerEvent', {
        defaultMessage: 'Trigger event',
      }),
      description: i18n.translate('workflows.dataReferencePicker.triggerEventDescription', {
        defaultMessage: "Data from this workflow's trigger.",
      }),
      items: [],
    });
  }

  const stepRefs =
    definition == null
      ? []
      : stepsScope === 'allSteps'
        ? getAllDocumentOrderSteps(definition.steps)
        : getDocumentOrderPredecessors(definition.steps, currentStepName);

  groups.push({
    id: 'steps',
    title: i18n.translate('workflows.dataReferencePicker.steps', {
      defaultMessage: 'Steps',
    }),
    description:
      stepsScope === 'allSteps'
        ? i18n.translate('workflows.dataReferencePicker.stepsAllDescription', {
            defaultMessage:
              'Output from any step in this workflow — outputs are evaluated after the run finishes.',
          })
        : i18n.translate('workflows.dataReferencePicker.stepsDescription', {
            defaultMessage:
              "Output from steps in this workflow that run before the one you're editing.",
          }),
    items: buildStepEntities(stepRefs, connectors, stepScope?.steps),
    emptyMessage:
      stepsScope === 'allSteps'
        ? i18n.translate('workflows.dataReferencePicker.stepsAllEmpty', {
            defaultMessage: 'No steps in this workflow yet.',
          })
        : i18n.translate('workflows.dataReferencePicker.stepsEmpty', {
            defaultMessage: 'No earlier steps — this is the first step in the workflow.',
          }),
  });

  groups.push(buildContextGroup(definition, stepScope?.inputs));

  return { groups };
};

/** Flatten insertable leaves for global search (any depth, including undrilled entities). */
export const flattenDataReferenceLeaves = (
  catalogOrItems: DataReferenceCatalog | readonly DataReferenceItem[]
): DataReferenceItem[] => {
  const leaves: DataReferenceItem[] = [];
  const walk = (list: readonly DataReferenceItem[]) => {
    for (const item of list) {
      if (item.children?.length && (item.isEntity || item.drillable)) {
        walk(item.children);
      } else if (isDataReferenceInsertable(item)) {
        leaves.push(item);
      }
    }
  };

  if ('groups' in catalogOrItems) {
    for (const group of catalogOrItems.groups) {
      walk(group.items);
    }
  } else {
    walk(catalogOrItems);
  }
  return leaves;
};

export const formatDataReferenceToken = (path: string): string => `{{ ${path} }}`;

/** The path in a token made by {@link formatDataReferenceToken}; undefined when the text is not one. */
export const referencePathOfToken = (token: string): string | undefined =>
  /^\{\{\s*(\S.*?)\s*\}\}$/.exec(token.trim())?.[1];

/** Value form: keeps the referenced data's type (list stays a list), only valid as a whole value. */
export const formatValueReferenceToken = (path: string): string => `\${{ ${path} }}`;

/** Known `FieldIcon` types for the labels the catalog can produce; anything else reads as unknown. */
const ICON_TYPE_ALIASES: Readonly<Record<string, string>> = {
  integer: 'number',
  record: 'object',
};

/**
 * Maps a catalog `typeLabel` (`string[]`, `integer`, `string | null`…) to the `FieldIcon`
 * type that draws it, so typed lists and unions don't fall back to the unknown icon.
 */
export const toReferenceIconType = (typeLabel: string): string => {
  if (typeLabel.endsWith('[]')) return 'array';
  if (typeLabel.includes(' | ')) {
    const members = typeLabel.split(' | ').filter((member) => member !== 'null');
    return members.length === 1 ? toReferenceIconType(members[0]) : 'unknown';
  }
  return ICON_TYPE_ALIASES[typeLabel] ?? typeLabel;
};

/** Cap on array elements shown from a sample, so large outputs (e.g. ES hits) stay readable. */
const MAX_SAMPLE_ARRAY_ITEMS = 10;
/** Caps on object keys per level and nesting depth, for the same reason. */
const MAX_SAMPLE_KEYS = 50;
const MAX_SAMPLE_DEPTH = 6;

const isSampleContainer = (value: unknown): value is Record<string, unknown> | unknown[] =>
  typeof value === 'object' && value !== null;

const sampleTypeLabel = (value: unknown): string => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
};

interface SampleEntry {
  readonly path: string;
  readonly label: string;
  readonly value: unknown;
}

const sampleEntries = (path: string, value: Record<string, unknown> | unknown[]): SampleEntry[] =>
  Array.isArray(value)
    ? value.slice(0, MAX_SAMPLE_ARRAY_ITEMS).map((entry, index) => ({
        path: `${path}[${index}]`,
        label: `[${index}]`,
        value: entry,
      }))
    : Object.entries(value)
        .slice(0, MAX_SAMPLE_KEYS)
        .map(([key, entry]) => ({
          path: appendPathSegment(path, key),
          label: key,
          value: entry,
        }));

const buildSampleItem = (
  { path, label, value }: SampleEntry,
  originLabel: string,
  depth = 0
): DataReferenceItem => {
  if (!isSampleContainer(value) || depth >= MAX_SAMPLE_DEPTH) {
    return {
      path,
      label,
      typeLabel: sampleTypeLabel(value),
      // A container this deep is not expanded, and is too large to print as a subtitle.
      ...(isSampleContainer(value) ? {} : { subtitle: formatConstValue(value) }),
      drillable: false,
      originLabel,
    };
  }
  const children = sampleEntries(path, value).map((entry) =>
    buildSampleItem(entry, originLabel, depth + 1)
  );
  return {
    path,
    label,
    typeLabel: sampleTypeLabel(value),
    drillable: children.length > 0 && !Array.isArray(value),
    originLabel,
    ...(children.length > 0 ? { children } : {}),
  };
};

/**
 * Overlays a runtime sample onto a catalog item: matching paths get the value as
 * their subtitle, sample keys the schema doesn't know about are appended.
 */
export const overlayValueSample = (item: DataReferenceItem, value: unknown): DataReferenceItem => {
  if (value === undefined) return item;

  const existing = item.children ?? [];
  // Opaque step output: its only child shares the entity's path, so the sample goes under it.
  if (
    item.isEntity &&
    existing.length === 1 &&
    existing[0].path === item.path &&
    !existing[0].isEntity
  ) {
    return { ...item, children: [overlayValueSample(existing[0], value)] };
  }

  if (!isSampleContainer(value)) {
    return item.isEntity ? item : { ...item, subtitle: formatConstValue(value) };
  }

  const sampled = sampleEntries(item.path, value);
  const sampledByPath = new Map(sampled.map((entry) => [entry.path, entry]));
  const knownPaths = new Set(existing.map((child) => child.path));
  const children = [
    ...existing.map((child) => {
      const entry = sampledByPath.get(child.path);
      return entry ? overlayValueSample(child, entry.value) : child;
    }),
    ...sampled
      .filter((entry) => !knownPaths.has(entry.path))
      .map((entry) => buildSampleItem(entry, item.originLabel)),
  ];
  // A list stays insertable as a whole while its elements are listed.
  return children.length > 0
    ? { ...item, drillable: Array.isArray(value) ? item.drillable : true, children }
    : item;
};
