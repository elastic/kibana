/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import type { ConnectorSpec } from '@kbn/connector-specs';
import { authTypeSpecs, connectorsSpecs } from '@kbn/connector-specs';
import { getSchemaForAuthType } from '@kbn/connector-specs/src/lib/get_schema_for_auth_type';
import { getMeta } from '../schema_connector_metadata';
import { WidgetType } from './types';

const REGISTERED: ReadonlySet<string> = new Set(Object.values(WidgetType));

const wrapped = (field: z.ZodType): z.ZodType | undefined =>
  field instanceof z.ZodOptional || field instanceof z.ZodDefault || field instanceof z.ZodNullable
    ? (field.unwrap() as z.ZodType)
    : undefined;

/** The widgets a schema's fields name in their metadata, with the field each is on. */
const namedWidgets = (schema: z.ZodType, path: string): Array<[string, string]> => {
  const inner = wrapped(schema);
  const widget = getMeta(schema).widget;
  const own: Array<[string, string]> = typeof widget === 'string' ? [[path, widget]] : [];
  if (inner) {
    return [...own, ...namedWidgets(inner, path)];
  }
  if (!(schema instanceof z.ZodObject)) {
    return own;
  }
  return [
    ...own,
    ...Object.entries(schema.shape as Record<string, z.ZodType>).flatMap(([key, field]) =>
      namedWidgets(field, `${path}.${key}`)
    ),
  ];
};

const unregistered = (widgets: Array<[string, string]>): string[] =>
  widgets.filter(([, widget]) => !REGISTERED.has(widget)).map(([path, w]) => `${path}: ${w}`);

describe('widgets that connector specs name', () => {
  it.each(
    Object.entries(authTypeSpecs).filter(([, spec]) => typeof spec === 'object' && 'schema' in spec)
  )('auth type %s names only registered widgets', (name, spec) => {
    expect(unregistered(namedWidgets((spec as { schema: z.ZodType }).schema, name))).toEqual([]);
  });

  it.each(Object.entries(connectorsSpecs) as Array<[string, ConnectorSpec]>)(
    'connector %s names only registered widgets',
    (name, { schema, auth }) => {
      const widgets = [
        ...(schema ? namedWidgets(schema, `${name}.config`) : []),
        ...(auth?.types ?? []).flatMap((entry) =>
          namedWidgets(
            getSchemaForAuthType(entry).schema,
            `${name}.auth.${typeof entry === 'string' ? entry : entry.type}`
          )
        ),
      ];
      expect(unregistered(widgets)).toEqual([]);
    }
  );

  it('reports a widget the registry lacks', () => {
    const schema = z.object({ body: z.string().meta({ widget: 'json' }).optional() });

    expect(unregistered(namedWidgets(schema, 'config'))).toEqual(['config.body: json']);
  });
});
