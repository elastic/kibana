/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';

export const spanKinds = ['INTERNAL', 'CLIENT', 'SERVER', 'PRODUCER', 'CONSUMER'] as const;

const isIdentifier = (name: string) => /^[_\p{XID_Start}][_\p{XID_Continue}]*$/u.test(name);

export function isScopedReference(reference: string): boolean {
  const [moduleName, path, ...extra] = reference.split(':');
  if (!path || extra.length || !moduleName.split('.').every(isIdentifier)) return false;
  const parts = path.split('.');
  const member = parts.pop() ?? '';
  return (
    parts.every(isIdentifier) &&
    (parts.length > 0 || !member.includes('*')) &&
    isIdentifier(member.replaceAll('*', '_'))
  );
}

const selectorsSchema = lazySchema(() =>
  z
    .array(
      z.union([
        z.string().refine((name) => name === '*' || isIdentifier(name)),
        z.int().nonnegative(),
      ])
    )
    .refine((selectors) => selectors.length <= 1 || !selectors.includes('*'))
);

const targetSchema = lazySchema(() =>
  z.looseObject({
    events: z.array(z.string()).optional(),
    capture_args: selectorsSchema.optional(),
    span_kind: z.enum(spanKinds).optional(),
  })
);

const targetsSchema = lazySchema(() =>
  z.record(z.string().refine(isScopedReference), targetSchema)
);

export type Target = z.infer<typeof targetSchema>;
export type Targets = z.infer<typeof targetsSchema>;

export function parseTargets(value?: string): Targets | undefined {
  if (!value) return {};
  try {
    return targetsSchema.safeParse(JSON.parse(value)).data;
  } catch {
    return undefined;
  }
}

export function parseSelectors(input: string): Target['capture_args'] {
  if (!input.trim()) return [];
  const selectors = input.split(',').map((part) => {
    const token = part.trim();
    return /^\d+$/.test(token) ? Number(token) : token;
  });
  return selectorsSchema.safeParse(selectors).data;
}
