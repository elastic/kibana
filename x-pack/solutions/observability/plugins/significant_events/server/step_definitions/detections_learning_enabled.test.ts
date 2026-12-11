/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { SourcesClient } from '@kbn/nightshift-sources-plugin/server';
import { detectionsLearningEnabledStepDefinition } from './detections_learning_enabled';

const request = {} as KibanaRequest;

const createDefinition = (isEnabled: boolean, list: SourcesClient['list']) =>
  detectionsLearningEnabledStepDefinition({
    isEnabled: () => isEnabled,
    getSourcesClient: async () => ({ list }) as unknown as SourcesClient,
  });

const createContext = () =>
  ({
    input: {},
    rawInput: {},
    contextManager: {
      getFakeRequest: jest.fn().mockReturnValue(request),
    },
  }) as never;

it('does not read the catalog when learning is disabled', async () => {
  const list = jest.fn();
  const definition = createDefinition(false, list);

  await expect(definition.handler(createContext())).resolves.toEqual({
    output: { enabled: false, has_enabled_source: false },
  });
  expect(list).not.toHaveBeenCalled();
});

it('reports no enabled source when the catalog has none', async () => {
  const list = jest.fn().mockResolvedValue({ sources: [], total: 0, page: 1, perPage: 1 });
  const definition = createDefinition(true, list);

  await expect(definition.handler(createContext())).resolves.toEqual({
    output: { enabled: true, has_enabled_source: false },
  });
  expect(list).toHaveBeenCalledWith({ page: 1, perPage: 1, enabled: true });
});

it('reports an enabled source when the catalog has one', async () => {
  const list = jest.fn().mockResolvedValue({ sources: [{}], total: 3, page: 1, perPage: 1 });
  const getSourcesClient = jest.fn(async () => ({ list }) as unknown as SourcesClient);
  const definition = detectionsLearningEnabledStepDefinition({
    isEnabled: () => true,
    getSourcesClient,
  });

  await expect(definition.handler(createContext())).resolves.toEqual({
    output: { enabled: true, has_enabled_source: true },
  });
  expect(getSourcesClient).toHaveBeenCalledWith(request);
});
