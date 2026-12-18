/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Agent as SupertestAgent, Test as SupertestTest } from 'supertest';
import { getStatefulInternalRequestHeaders } from './saml_auth/default_request_headers';

const HTTP_VERBS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'] as const;

type SupertestClient = Record<(typeof HTTP_VERBS)[number], (url: string) => SupertestTest>;

/**
 * Sets the headers Kibana's own browser client sends on every request made through the agent.
 *
 * FTR suites stand in for that client, so with `server.restrictInternalApis` enabled an
 * `/internal/*` route answers 400 unless the request carries `x-elastic-internal-origin`.
 * Setting it on the agent keeps it off the individual call sites, including the GETs that
 * carry no headers at all today. A call site that sets its own headers still wins, because
 * superagent applies `.set()` in call order.
 *
 * Suites that assert the restriction itself must not use a wrapped agent.
 */
export function withInternalOrigin<T extends SupertestAgent>(agent: T): T {
  const headers = getStatefulInternalRequestHeaders();
  const client = agent as unknown as SupertestClient;

  return new Proxy(agent, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && (HTTP_VERBS as readonly string[]).includes(prop)) {
        const verb = prop as (typeof HTTP_VERBS)[number];
        return (url: string) => client[verb](url).set(headers);
      }

      return Reflect.get(target, prop, receiver);
    },
  });
}
