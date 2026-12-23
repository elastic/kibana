/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isNumber, isString, isBoolean, isObject } from 'lodash';
import type {
  ResilientUpdateFieldValue,
  ResilientTextAreaField,
  ResilientFieldPrimitives,
  UpdateIncidentRequest,
  CreateIncidentData,
  Incident,
  ResilientFieldMeta,
} from '@kbn/connector-schemas/resilient';

const getValueFromOldField = (
  fieldMeta: ResilientFieldMeta,
  value: unknown
): ResilientFieldPrimitives => {
  switch (fieldMeta.input_type) {
    case 'textarea':
      return value === null || value === undefined
        ? null
        : (value as ResilientTextAreaField['textarea']);
    case 'multiselect':
    case 'select':
    case 'select_owner':
    case 'datetimepicker':
    case 'datepicker':
    case 'boolean':
    case 'number':
    case 'text':
      return value as ResilientFieldPrimitives;
    default:
      return null;
  }
};

export function validateValues(
  fieldMeta: ResilientFieldMeta,
  givenValues: ResilientFieldPrimitives[]
) {
  const valuesMeta = fieldMeta.values;
  if (valuesMeta && Array.isArray(valuesMeta)) {
    if (!givenValues.every((id) => valuesMeta.some((option) => option.value === id))) {
      throw new Error(
        `Invalid values provided to ${fieldMeta.name}: ${JSON.stringify(
          givenValues,
          null,
          2
        )}. Accepted values: ${valuesMeta.map((v) => `${v.value} (for "${v.label}")`)}`
      );
    }
  }
  return true;
}

const SELECT_INPUT_TYPES: ReadonlySet<string> = new Set(['select', 'select_owner', 'multiselect']);

const SUPPORTED_INPUT_TYPES: ReadonlySet<string> = new Set([
  ...SELECT_INPUT_TYPES,
  'textarea',
  'datetimepicker',
  'datepicker',
  'boolean',
  'number',
  'text',
]);

/**
 * Checks a value supplied by the user against the options of a select-like field. Empty values are
 * valid: they mean that nothing was selected. Only `multiselect` fields accept an array.
 */
const validateSelectedValue = (fieldMeta: ResilientFieldMeta, value: unknown) => {
  if (!SELECT_INPUT_TYPES.has(fieldMeta.input_type) || value === null || value === undefined) {
    return;
  }
  const isMultiselect = fieldMeta.input_type === 'multiselect';
  validateValues(
    fieldMeta,
    isMultiselect && Array.isArray(value) ? value : [value as ResilientFieldPrimitives]
  );
};

function getValueFieldShape(
  fieldMeta: ResilientFieldMeta,
  value: ResilientFieldPrimitives,
  oldValue?: ResilientFieldPrimitives
): ResilientUpdateFieldValue {
  switch (fieldMeta.input_type) {
    case 'textarea':
      if (value === null || value === undefined) {
        return { textarea: null };
      } else if (typeof value === 'object' && 'format' in value && 'content' in value) {
        return {
          textarea: {
            ...value,
          },
        };
      } else {
        return {
          textarea: {
            format: isObject(oldValue) && 'format' in oldValue ? oldValue?.format : 'text',
            content: value,
          },
        };
      }

    case 'multiselect':
      if (value === null || value === undefined) {
        return {};
      }
      return { ids: Array.isArray(value) ? value : [value] };
    case 'select':
    case 'select_owner':
      if (value === null || value === undefined) {
        return {};
      }
      return { id: value };
    case 'datetimepicker':
    case 'datepicker':
      return isNumber(value) ? { date: value } : {};
    case 'boolean':
      return isBoolean(value) ? { boolean: value } : {};
    case 'number':
      return isNumber(value) ? { object: value } : {};
    case 'text':
      return isString(value) ? { text: value } : {};
    default:
      return {};
  }
}

export const formatUpdateRequest = ({
  oldIncident,
  newIncident,
  fields,
}: {
  oldIncident: Record<string, unknown>;
  newIncident: Record<string, unknown>;
  fields: ResilientFieldMeta[];
}): UpdateIncidentRequest => {
  const { additionalFields, ...root } = newIncident;
  // We can merge the root and the additional fields since they are treated the same
  // in update requests to Resilient
  const updates: Record<string, unknown> = { ...(additionalFields || {}), ...root };
  const fieldsRecord = transformFieldMetadataToRecord(fields);
  return {
    changes: Object.keys(updates).flatMap((key) => {
      let name = key;

      if (key === 'incidentTypes') {
        name = 'incident_type_ids';
      }

      if (key === 'severityCode') {
        name = 'severity_code';
      }

      const fieldMeta = fieldsRecord[name];
      if (!fieldMeta) {
        // if we don't have metadata about the field, we can't process it
        throw new Error(`No metadata found for field ${name}`);
      }

      // We don't know the shape Resilient expects for these, so we leave the field untouched
      if (!SUPPORTED_INPUT_TYPES.has(fieldMeta.input_type)) {
        return [];
      }

      let oldValue = oldIncident[name] ? oldIncident[name] : oldIncident[key];
      if (fieldMeta.prefix) {
        oldValue = oldIncident[fieldMeta.prefix]
          ? (oldIncident[fieldMeta.prefix] as Record<string, unknown>)[key]
          : null;
      }

      const newValue = (updates[name] ? updates[name] : updates[key]) as ResilientFieldPrimitives;
      // Only the new value is validated, the current one may no longer be an option in Resilient
      validateSelectedValue(fieldMeta, newValue);

      const oldValueShape = getValueFieldShape(
        fieldMeta,
        getValueFromOldField(fieldMeta, oldValue)
      );
      const newValueShape = getValueFieldShape(
        fieldMeta,
        newValue,
        oldValue as ResilientFieldPrimitives
      );
      return [
        {
          field: { name },
          old_value: oldValueShape,
          new_value: newValueShape,
        },
      ];
    }),
  };
};

export function transformFieldMetadataToRecord(
  fields: ResilientFieldMeta[]
): Record<string, ResilientFieldMeta> {
  return fields.reduce<Record<string, ResilientFieldMeta>>((acc, field) => {
    acc[field.name] = {
      name: field.name,
      input_type: field.input_type,
      read_only: field.read_only,
      required: field.required,
      text: field.text,
      prefix: field.prefix,
      values: field.values,
    };
    return acc;
  }, {});
}

export function prepareAdditionalFieldsForCreation(
  fields: ResilientFieldMeta[],
  additionalFields: NonNullable<Incident['additionalFields']>
): Partial<CreateIncidentData> {
  const { properties, ...rest } = additionalFields as Record<string, unknown>;
  const flattenedAdditionalFields = { ...(properties ?? {}), ...rest };
  const data: Partial<CreateIncidentData> = {};
  const fieldsMetaData = transformFieldMetadataToRecord(fields);

  Object.entries(flattenedAdditionalFields).forEach(([key, value]) => {
    const fieldMeta = fieldsMetaData[key];

    if (fieldMeta) {
      validateSelectedValue(fieldMeta, value);
    }

    // Some fields need to be prefixed
    if (fieldMeta && fieldMeta.prefix) {
      if (!data[fieldMeta.prefix]) {
        data[fieldMeta.prefix] = {};
      }
      (data[fieldMeta.prefix] as Record<string, unknown>)[key] = value;
    } else {
      data[key] = value;
    }
  });

  return data;
}
