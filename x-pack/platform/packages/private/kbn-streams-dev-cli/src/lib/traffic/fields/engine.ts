/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Random } from '../random';
import type { Signal } from '../sources';
import { createValueGenerator, isMetricDimension } from './generators';
import type { CaseSpec, FieldScalar, FieldSpec, FieldValue, FieldsSpec, LogLevel } from './spec';

/** The fields an item already has, by name, for `when` and for message placeholders. */
export type FieldContext = Readonly<Record<string, FieldValue | undefined>>;

/**
 * One draw of every per-item field and of the case. Everything that describes the same event
 * (the spans of a trace, its document, its log record) is resolved from the same roll, so
 * they agree on the values and on the case.
 */
export interface FieldRoll {
  /** Generated values by field name; a field that is absent this time has no entry. */
  values: ReadonlyMap<string, FieldValue>;
  /** Where in [0, 1) the item falls; each case owns a slice of that range. */
  caseDraw: number;
}

/** What custom fields make of one item of one signal. */
export interface ResolvedFields {
  attributes: Record<string, FieldValue>;
  body?: string;
  level?: LogLevel;
  caseName?: string;
}

/** Custom fields of a fields file, ready to be applied to telemetry. */
export interface FieldsEngine {
  /** Draws the per-item fields for an event dated `timestampMs`. */
  roll: (timestampMs: number) => FieldRoll;
  /** Works out what an item of a signal carries: its fields, and its case if one applies. */
  resolve: (roll: FieldRoll, context: FieldContext, signal: Signal) => ResolvedFields;
  /** The resource fields of one emitter: drawn once, then the same for as long as it runs. */
  resourceValues: (resourceKey: string) => Readonly<Record<string, FieldValue>>;
  /** Names of the resource fields. */
  resourceFieldNames: readonly string[];
  /** Remembers the case an item was made for, so accepted items can be counted per case. */
  tag: <T extends object>(item: T, caseName: string | undefined) => T;
  caseOf: (item: object) => string | undefined;
}

interface CaseSlice extends CaseSpec {
  from: number;
  to: number;
}

const PLACEHOLDER = /\{\{\s*([^{}\s]+)\s*\}\}/g;

const formatValue = (value: FieldValue | undefined): string => {
  if (value === undefined || value === null) {
    return '';
  }
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
};

/** Fills the `{{field.name}}` placeholders of a message. A field the item lacks leaves nothing. */
export const renderTemplate = (template: string, fields: FieldContext): string =>
  template.replace(PLACEHOLDER, (_placeholder, name: string) => formatValue(fields[name]));

const matches = (when: CaseSpec['when'], fields: FieldContext): boolean =>
  Object.entries(when ?? {}).every(([name, expected]) => {
    const actual = fields[name];
    if (actual === undefined) {
      return false;
    }
    const accepted: FieldScalar[] = Array.isArray(expected) ? expected : [expected];
    // Compared as text, so `200` in a file matches the number an attribute carries.
    return accepted.some((candidate) => formatValue(candidate) === formatValue(actual));
  });

/** Creates the engine that applies a fields file to generated telemetry. */
export const createFieldsEngine = (spec: FieldsSpec, random: Random): FieldsEngine => {
  const toGenerated = (field: FieldSpec) => ({
    field,
    generate: createValueGenerator(field, random),
  });
  const itemFields = spec.fields.filter(({ scope }) => scope !== 'resource').map(toGenerated);
  const resourceFields = spec.fields.filter(({ scope }) => scope === 'resource').map(toGenerated);
  const declared = new Map(spec.fields.map((field) => [field.name, field]));

  let claimed = 0;
  const slices: CaseSlice[] = spec.cases.map((one) => {
    const slice = { ...one, from: claimed, to: claimed + one.weight };
    claimed = slice.to;
    return slice;
  });

  /** Whether a field, or a name only a case sets, travels with a signal. */
  const carriedBy = (name: string, signal: Signal): boolean => {
    const field = declared.get(name);
    if (field?.signals) {
      return field.signals.includes(signal);
    }
    // A name only cases set is a constant, which suits a metric as well as anything else.
    return signal !== 'metrics' || field === undefined || isMetricDimension(field);
  };

  const byResource = new Map<string, Readonly<Record<string, FieldValue>>>();
  const cases = new WeakMap<object, string>();
  const isPresent = ({ presence = 1 }: FieldSpec): boolean => presence >= 1 || random() < presence;

  return {
    resourceFieldNames: resourceFields.map(({ field }) => field.name),

    roll: (timestampMs) => {
      const values = new Map<string, FieldValue>();
      for (const { field, generate } of itemFields) {
        if (isPresent(field)) {
          values.set(field.name, generate(timestampMs));
        }
      }
      return { values, caseDraw: random() };
    },

    resolve: ({ values, caseDraw }, context, signal) => {
      const rolled = Object.fromEntries(values);
      const attributes = Object.fromEntries(
        Object.entries(rolled).filter(([name]) => carriedBy(name, signal))
      );
      // The slice is the same whatever the item, so a trace's spans agree on the case; `when`
      // then decides which of them actually take it.
      const slice = slices.find(({ from, to }) => caseDraw >= from && caseDraw < to);
      const selected = slice && matches(slice.when, { ...context, ...rolled }) ? slice : undefined;
      for (const [name, value] of Object.entries(selected?.set ?? {})) {
        if (carriedBy(name, signal)) {
          attributes[name] = value;
        }
      }

      const template = selected?.body ?? spec.body;
      return {
        attributes,
        body:
          template === undefined
            ? undefined
            : renderTemplate(template, { ...context, ...rolled, ...selected?.set }),
        level: selected?.level ?? spec.level,
        caseName: selected?.name,
      };
    },

    resourceValues: (resourceKey) => {
      let values = byResource.get(resourceKey);
      if (!values) {
        values = Object.fromEntries(
          resourceFields
            .filter(({ field }) => isPresent(field))
            .map(({ field, generate }) => [field.name, generate(Date.now())])
        );
        byResource.set(resourceKey, values);
      }
      return values;
    },

    tag: (item, caseName) => {
      if (caseName !== undefined) {
        cases.set(item, caseName);
      }
      return item;
    },
    caseOf: (item) => cases.get(item),
  };
};
