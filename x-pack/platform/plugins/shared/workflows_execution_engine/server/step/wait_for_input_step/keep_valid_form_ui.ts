/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FormUiSchema } from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';

interface KeptFormUi {
  /** The hints that the form accepts, or `undefined` when none can be kept. */
  readonly ui: Record<string, unknown> | undefined;
  /** The keys that were left out. `ui` itself when the rendered value is not a mapping. */
  readonly dropped: readonly string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The layout hints a form can show, out of the `with.ui` of a step after templating. A template can
 * render a value the form rejects (a help text over the limit, a widget it does not ship), and the
 * form would then drop every hint; so each key is checked on its own and only the bad ones are left out.
 */
export const keepValidFormUi = (rendered: unknown): KeptFormUi => {
  if (!isRecord(rendered)) return { ui: undefined, dropped: ['ui'] };
  const kept: Record<string, unknown> = {};
  const dropped: string[] = [];
  Object.entries(rendered).forEach(([key, value]) => {
    if (FormUiSchema.safeParse({ [key]: value }).success) kept[key] = value;
    else dropped.push(key);
  });
  // The limits on the whole (the number of fields) hold for what was kept, too.
  if (!FormUiSchema.safeParse(kept).success) return { ui: undefined, dropped: ['ui'] };
  return { ui: kept, dropped };
};
