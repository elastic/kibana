/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataViewBase, DataViewFieldBase } from '@kbn/es-query';
import { castEsToKbnFieldTypeName } from '@kbn/field-types';
import mappings from '../../generated/mappings.json';

interface MappingProperty {
  type?: string;
  properties?: Record<string, MappingProperty>;
  fields?: Record<string, MappingProperty>;
}

const EVENT_LOG_DATA_VIEW_TITLE = '.kibana-event-log-*';

const toField = (
  name: string,
  esType: string,
  subType: DataViewFieldBase['subType']
): DataViewFieldBase => ({
  name,
  type: castEsToKbnFieldTypeName(esType),
  esTypes: [esType],
  scripted: false,
  ...(subType ? { subType } : {}),
});

const toFields = (
  properties: Record<string, MappingProperty>,
  parentPath?: string,
  nestedPath?: string
): DataViewFieldBase[] =>
  Object.entries(properties).flatMap(
    ([key, { type, properties: children, fields: multiFields }]) => {
      const name = parentPath ? `${parentPath}.${key}` : key;
      if (children) {
        return toFields(children, name, type === 'nested' ? name : nestedPath);
      }
      if (!type) {
        return [];
      }
      const nested = nestedPath ? { nested: { path: nestedPath } } : undefined;
      return [
        toField(name, type, nested),
        ...Object.entries(multiFields ?? {}).flatMap(([multiKey, { type: multiType }]) =>
          multiType
            ? [toField(`${name}.${multiKey}`, multiType, { multi: { parent: name }, ...nested })]
            : []
        ),
      ];
    }
  );

let eventLogDataView: DataViewBase | undefined;

/** Returns a data view built from the event log index mappings, so KQL conversion can use field types. */
export const getEventLogDataView = (): DataViewBase => {
  eventLogDataView ??= { title: EVENT_LOG_DATA_VIEW_TITLE, fields: toFields(mappings.properties) };
  return eventLogDataView;
};
