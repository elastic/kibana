/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * PROTOTYPE ONLY. App header menu for picking the simulated load error, see
 * `prototype_error_states.ts`.
 */

import type { AppHeaderMenu } from '@kbn/app-header';

import type { SimulatedErrorScenario } from './prototype_error_states';

const SCENARIO_OPTIONS: ReadonlyArray<{ id: SimulatedErrorScenario; label: string }> = [
  { id: 'none', label: 'No error' },
  { id: 'no_data', label: 'No data in bucket' },
  { id: 'access_denied', label: 'Access denied' },
  { id: 'unreachable', label: 'Data source unreachable' },
  { id: 'parse_error', label: 'File parse error' },
  { id: 'unknown', label: 'Unknown error' },
];

interface PrototypeErrorMenuParams {
  scenario: SimulatedErrorScenario;
  onScenarioChange: (scenario: SimulatedErrorScenario) => void;
}

/** Prototype-only app header menu for simulating load errors in the schema and preview steps. */
export const getPrototypeErrorMenu = ({
  scenario,
  onScenarioChange,
}: PrototypeErrorMenuParams): AppHeaderMenu => ({
  items: [
    {
      id: 'dataFederationSimulateErrors',
      label: 'Simulate errors',
      iconType: 'bug',
      testId: 'dataFederationSimulateErrorsToggle',
      tooltipContent:
        'Prototype only. The selected error keeps happening on every retry until you choose "No error".',
      items: SCENARIO_OPTIONS.map(({ id, label }) => ({
        id: `dataFederationSimulateErrors-${id}`,
        label,
        iconType: id === scenario ? 'check' : 'empty',
        isSelected: id === scenario,
        run: () => onScenarioChange(id),
      })),
    },
  ],
});
