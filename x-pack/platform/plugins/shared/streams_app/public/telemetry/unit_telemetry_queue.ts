/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { safeTrack } from './safe_track';
import type { UnitTelemetry } from './unit_client';

export const MAX_QUEUED_UNIT_EVENTS = 100;

interface UnitCall {
  method: string;
  args: unknown[];
}

const UNIT_METHOD = /^(track|setUnitContext$|clearUnitContext$)/;
const isEvent = ({ method }: UnitCall) => method.startsWith('track');

/**
 * Adds the unit tracking methods to the client before their code has loaded. Calls wait in order
 * and replay once it has. If loading fails, they are dropped and later calls do nothing.
 */
export const withUnitTelemetry = <T extends object>(
  client: T,
  loading: Promise<UnitTelemetry>
): T & UnitTelemetry => {
  let queue: UnitCall[] | undefined = [];
  let unitClient: UnitTelemetry | undefined;

  const run = ({ method, args }: UnitCall) =>
    safeTrack(() => {
      if (unitClient) Reflect.apply(Reflect.get(unitClient, method), unitClient, args);
    });

  const send = (call: UnitCall) => {
    if (!queue) {
      run(call);
    } else if (isEvent(call)) {
      if (queue.length < MAX_QUEUED_UNIT_EVENTS) queue.push(call);
    } else {
      // A full queue still takes the latest context, or later events would report the wrong unit.
      const last = queue.at(-1);
      if (last && !isEvent(last)) queue.pop();
      queue.push(call);
    }
  };

  loading.then(
    (loaded) => {
      unitClient = loaded;
      queue?.forEach(run);
      queue = undefined;
    },
    () => {
      queue = undefined;
    }
  );

  // Generic on purpose: a stub per method would add the whole list to the page load bundle.
  return new Proxy(client, {
    get: (target, property) =>
      typeof property === 'string' && !(property in target) && UNIT_METHOD.test(property)
        ? (...args: unknown[]) => send({ method: property, args })
        : Reflect.get(target, property),
  }) as T & UnitTelemetry;
};
