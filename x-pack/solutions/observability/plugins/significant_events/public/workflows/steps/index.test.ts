/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { workflowsExtensionsMock } from '@kbn/workflows-extensions/public/mocks';
import { registerSignificantEventsStepDefinitions } from '.';

describe('registerSignificantEventsStepDefinitions', () => {
  it('registers every step with one loader', () => {
    const workflowsExtensions = workflowsExtensionsMock.createSetup();
    registerSignificantEventsStepDefinitions(workflowsExtensions);

    expect(workflowsExtensions.registerStepDefinition).not.toHaveBeenCalled();
    expect(workflowsExtensions.registerStepDefinitions).toHaveBeenCalledTimes(1);
  });

  it('does nothing when workflowsExtensions is unavailable', () => {
    expect(() => registerSignificantEventsStepDefinitions(undefined)).not.toThrow();
  });
});
