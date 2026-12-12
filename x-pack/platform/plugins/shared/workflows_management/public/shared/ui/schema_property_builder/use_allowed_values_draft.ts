/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type React from 'react';
import { useEffect, useState } from 'react';

const parseAllowedValues = (text: string): string[] =>
  text
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

const sameValues = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/**
 * The text of a comma-separated list of allowed values. The values are applied as they are typed,
 * but the text stays as typed, so the comma and the space after it do not vanish before the next
 * value; it is written out as a clean list when the field is left, or when the values change from
 * elsewhere (a type change clears them).
 */
export const useAllowedValuesDraft = (
  values: readonly string[],
  apply: (next: string[]) => void
): {
  readonly value: string;
  readonly onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  readonly onBlur: () => void;
} => {
  const [typed, setTyped] = useState(values.join(', '));

  useEffect(() => {
    setTyped((current) =>
      sameValues(parseAllowedValues(current), values) ? current : values.join(', ')
    );
  }, [values]);

  return {
    value: typed,
    onChange: (event) => {
      setTyped(event.target.value);
      apply(parseAllowedValues(event.target.value));
    },
    onBlur: () => setTyped(values.join(', ')),
  };
};
