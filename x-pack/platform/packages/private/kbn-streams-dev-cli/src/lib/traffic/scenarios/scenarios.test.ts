/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRAFFIC_SCENARIOS } from '.';

describe('traffic scenarios', () => {
  describe.each(TRAFFIC_SCENARIOS.map((scenario) => [scenario.id, scenario] as const))(
    '%s',
    (_id, { serviceGraph, entryService, faultyService, entryOperations, businessEvent }) => {
      const names = serviceGraph.services.map(({ name }) => name);

      it('names an entry and a faulty service that exist in its graph', () => {
        expect(names).toContain(entryService);
        expect(names).toContain(faultyService);
      });

      it('only connects services of the graph', () => {
        for (const { source, target } of serviceGraph.edges) {
          expect(names).toContain(source);
          expect(names).toContain(target);
        }
        for (const { calls } of entryOperations) {
          expect([undefined, ...names]).toContain(calls);
        }
      });

      it('gives every service something to log', () => {
        for (const { messages } of serviceGraph.services) {
          expect(messages.success.length).toBeGreaterThan(0);
          expect(messages.error.length).toBeGreaterThan(0);
        }
      });

      it('writes its business event from one of its entry operations', () => {
        expect(entryOperations.map(({ route }) => route)).toContain(businessEvent.route);
      });
    }
  );
});
