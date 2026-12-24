/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { BehaviorSubject } from 'rxjs';
import type { OptionsListESQLControlState } from '@kbn/controls-schemas';
import type { SerializableRecord } from '@kbn/utility-types';

// Mirrors `PublishingSubject` of `@kbn/presentation-publishing`, which this package cannot depend on.
type PublishingSubject<T extends unknown = unknown> = Omit<
  BehaviorSubject<T>,
  'next' | 'observers'
>;

/**
 * Value Elasticsearch reads as "Any" when it is the value of a query parameter: the supported
 * conditions that compare with the parameter match everything, and an unnamed `STATS ... BY ??param` key is dropped.
 */
export const ESQL_ANY_VALUE = '__ANY__';

/**
 * Prefix a variable name carries in an ES|QL query. Determined by the variable's
 * {@link ESQLVariableType} — derive it with `getVariableNamePrefix` from `@kbn/esql-controls-utils`
 * rather than hardcoding a prefix.
 */
export enum VariableNamePrefix {
  /** Column and function names, e.g. `STATS COUNT(??field)`. */
  IDENTIFIER = '??',
  /** Literal values, e.g. `WHERE machine.os == ?os`. */
  VALUE = '?',
}

/**
 * Kind of value an ES|QL variable holds. This also dictates the variable's prefix in a query:
 * `FIELDS` and `FUNCTIONS` are identifiers and take `??`; everything else takes `?`.
 * Using the wrong prefix makes Elasticsearch reject the query.
 */
export enum ESQLVariableType {
  TIME_LITERAL = 'time_literal',
  FIELDS = 'fields',
  VALUES = 'values',
  MULTI_VALUES = 'multi_values',
  FUNCTIONS = 'functions',
}
/**
 * Types of ES|QL controls
 * - STATIC_VALUES: Static values that are not dependent on any query
 * - VALUES_FROM_QUERY: Values that are dependent on an ES|QL query
 */
export enum EsqlControlType {
  STATIC_VALUES = 'STATIC_VALUES',
  VALUES_FROM_QUERY = 'VALUES_FROM_QUERY',
}

export type StaticESQLControl = Extract<
  OptionsListESQLControlState,
  { control_type: 'STATIC_VALUES' }
>;
export const isStaticESQLControl = (control?: object): control is StaticESQLControl => {
  return Boolean(
    control && 'control_type' in control && control.control_type === EsqlControlType.STATIC_VALUES
  );
};

export type QueryESQLControl = Extract<
  OptionsListESQLControlState,
  { control_type: 'VALUES_FROM_QUERY' }
>;
export const isQueryESQLControl = (control?: object): control is QueryESQLControl => {
  return Boolean(
    control &&
    'control_type' in control &&
    control.control_type === EsqlControlType.VALUES_FROM_QUERY
  );
};

export interface ESQLControlVariable extends SerializableRecord {
  key: string;
  value: string | number | (string | number)[];
  type: ESQLVariableType;
  meta?: SerializableRecord & {
    // `controlledBy` is the ID of the control that publishes the variable
    controlledBy?: string;
    // `group` allows grouping of variables
    group?: string;
    // `allowsAny` is set when the control can have no selection, which sends the "Any" value
    allowsAny?: boolean;
  };
}

export interface PublishesESQLVariable {
  esqlVariable$: PublishingSubject<ESQLControlVariable>;
}

export const apiPublishesESQLVariable = (
  unknownApi: unknown
): unknownApi is PublishesESQLVariable => {
  return Boolean(unknownApi && (unknownApi as PublishesESQLVariable)?.esqlVariable$ !== undefined);
};

export interface PublishesESQLVariables {
  esqlVariables$: PublishingSubject<ESQLControlVariable[]>;
}

export const apiPublishesESQLVariables = (
  unknownApi: unknown
): unknownApi is PublishesESQLVariables => {
  return Boolean(
    unknownApi && (unknownApi as PublishesESQLVariables)?.esqlVariables$ !== undefined
  );
};

interface HasVariableName {
  variable_name: string;
}

/**
 * Type guard to check if a control state object has a variable name property.
 * @param controlState - The control state object to check
 * @returns True if the control state has a defined variableName property
 */
export const controlHasVariableName = (controlState: unknown): controlState is HasVariableName => {
  return Boolean(
    controlState &&
    (controlState as HasVariableName)?.variable_name !== undefined &&
    typeof (controlState as HasVariableName).variable_name === 'string'
  );
};
