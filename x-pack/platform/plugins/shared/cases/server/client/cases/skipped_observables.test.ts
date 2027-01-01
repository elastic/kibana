/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { OBSERVABLE_TYPE_HOSTNAME, OBSERVABLE_TYPE_IPV4 } from '../../../common/constants';
import { getObservableDedupeKey } from '../../../common/observables/get_observable_dedupe_key';
import type { ObservablePost } from '../../../common/types/api';
import { getSkippedObservables } from './skipped_observables';

const ip = (value: string, description: string | null = null): ObservablePost => ({
  typeKey: OBSERVABLE_TYPE_IPV4.key,
  value,
  description,
});
const keysOf = (...observables: ObservablePost[]) =>
  new Set(observables.map(({ typeKey, value }) => getObservableDedupeKey(typeKey, value)));

describe('getSkippedObservables', () => {
  it('leaves out saved inputs and lists the rest as repeats or over the limit, in request order', () => {
    const saved = ip('10.0.0.1');
    const held = ip('10.0.0.2');
    const overLimit = ip('10.0.0.3');

    expect(
      getSkippedObservables([overLimit, saved, held], {
        saved: keysOf(saved),
        held: keysOf(held),
      })
    ).toEqual({ duplicates: [held], overLimit: [overLimit] });
  });

  it('lists every later input with a value as a repeat, whatever happened to the first', () => {
    const saved = ip('10.0.0.1');
    const overLimit = ip('10.0.0.3');
    const savedAgain = ip('10.0.0.1', 'other description');
    const overLimitAgain = ip('10.0.0.3', 'other description');

    expect(
      getSkippedObservables([saved, overLimit, savedAgain, overLimitAgain], {
        saved: keysOf(saved),
        held: new Set(),
      })
    ).toEqual({ duplicates: [savedAgain, overLimitAgain], overLimit: [overLimit] });
  });

  it('treats the same value of another type as a different observable', () => {
    const ipValue = ip('10.0.0.1');
    const hostValue: ObservablePost = {
      typeKey: OBSERVABLE_TYPE_HOSTNAME.key,
      value: '10.0.0.1',
      description: null,
    };

    expect(
      getSkippedObservables([ipValue, hostValue], { saved: keysOf(ipValue), held: new Set() })
    ).toEqual({ duplicates: [], overLimit: [hostValue] });
  });
});
