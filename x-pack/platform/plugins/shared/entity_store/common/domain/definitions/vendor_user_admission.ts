/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Condition } from '@kbn/streamlang';
import { isNotEmptyCondition } from './common_fields';

/**
 * Which event from an AI tool's vendor may create a user, source by source. A vendor row says one thing: this
 * account was seen acting. Each rule is judged on one event, so the fields it names must all be on that event.
 *
 * These rules are the only place the store names a vendor's dataset. Moving them to a vendor-neutral rule, or
 * out of the built-in definition, changes this file and the one line in `user.ts` that reads it.
 */
export interface VendorUserAdmission {
  /** The `entity.namespace` the vendor's events get, which is the first part of its dataset. */
  readonly namespace: string;
  readonly condition: Condition;
}

export const VENDOR_USER_ADMISSION: readonly VendorUserAdmission[] = [
  {
    // Any successful action by the actor counts. The integration maps the actor to `user.email` and the person
    // acted on to `user.target.email`, so someone only invited or removed never reaches `user.email`.
    namespace: 'cursor',
    condition: {
      and: [
        { field: 'entity.namespace', eq: 'cursor' },
        { field: 'data_stream.dataset', eq: 'cursor.audit' },
        { field: 'event.outcome', eq: 'success' },
        isNotEmptyCondition('user.email'),
      ],
    },
  },
  {
    // The observed signed-in account. The vendor's own account ID is not a condition here: it is a vendor
    // field, and whether real telemetry ever has an email without it is open.
    namespace: 'claude_code',
    condition: {
      and: [
        { field: 'entity.namespace', eq: 'claude_code' },
        { field: 'data_stream.dataset', eq: 'claude_code.events.otel' },
        isNotEmptyCondition('user.email'),
      ],
    },
  },
];

/** One event of any vendor that admits a user. */
export const vendorUserAdmitted: Condition = {
  or: VENDOR_USER_ADMISSION.map(({ condition }) => condition),
};
