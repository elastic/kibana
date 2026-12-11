/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import * as t from 'io-ts';
import type { FiltersParamCodec } from '../../common/filters_param';

/** A filters param in the URL, when `codec` takes it as it is; the router removes any other. */
export const filtersParamRt = <TName extends string>(
  name: string,
  codec: FiltersParamCodec<TName>
): t.Type<string, string, unknown> => {
  const isValid = (input: unknown): input is string =>
    typeof input === 'string' && input !== '' && codec.issue(input) === undefined;
  return new t.Type<string, string, unknown>(
    name,
    isValid,
    (input, context) => (isValid(input) ? t.success(input) : t.failure(input, context)),
    t.identity
  );
};
