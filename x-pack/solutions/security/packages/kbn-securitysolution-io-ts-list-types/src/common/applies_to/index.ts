/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import * as t from 'io-ts';
import { EXCEPTION_APPLIES_TO } from '@kbn/securitysolution-exceptions-common/rule_result_fields';

/** What an exception item applies to. An item without it applies to the fields of the source documents. */
export const appliesTo = t.keyof({
  [EXCEPTION_APPLIES_TO.RULE_RESULT_FIELDS]: null,
});
export type AppliesTo = t.TypeOf<typeof appliesTo>;

export const appliesToOrUndefined = t.union([appliesTo, t.undefined]);
export type AppliesToOrUndefined = t.TypeOf<typeof appliesToOrUndefined>;

/** An update sends `null` to change the item to apply to the fields of the source documents. */
export const appliesToOrNull = t.union([appliesTo, t.null]);
export type AppliesToOrNull = t.TypeOf<typeof appliesToOrNull>;
