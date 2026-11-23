/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { of } from 'rxjs';
import { coreMock } from '@kbn/core/public/mocks';
import type { WorkflowsExtensionsPublicPluginSetup } from '@kbn/workflows-extensions/public';
import { WebCrawlerPlugin } from './plugin';

describe('WebCrawlerPlugin', () => {
  it('sets up without the workflows extensions plugin', () => {
    expect(() => new WebCrawlerPlugin().setup(coreMock.createSetup(), {})).not.toThrow();
  });

  describe('workflow step', () => {
    const loadStep = async (isEnabled: boolean) => {
      const core = coreMock.createSetup();
      const coreStart = coreMock.createStart();
      coreStart.featureFlags.getBooleanValue$.mockReturnValue(of(isEnabled));
      core.getStartServices.mockResolvedValue([coreStart, {}, undefined]);
      const workflowsExtensions: jest.Mocked<WorkflowsExtensionsPublicPluginSetup> = {
        registerStepDefinition: jest.fn(),
        registerStepDefinitions: jest.fn(),
        registerTriggerDefinition: jest.fn(),
      };
      new WebCrawlerPlugin().setup(core, { workflowsExtensions });
      const [definitionOrLoader] = workflowsExtensions.registerStepDefinition.mock.calls[0];
      const definition = await (typeof definitionOrLoader === 'function'
        ? definitionOrLoader()
        : definitionOrLoader);
      expect(coreStart.featureFlags.getBooleanValue$).toHaveBeenCalledWith(
        'webCrawler.enabled',
        false
      );
      return definition;
    };

    it('is registered, lazily, when the feature flag is on', async () => {
      const definition = await loadStep(true);

      expect(definition?.id).toBe('webCrawl.run');
      expect(definition?.icon).toBeDefined();
    });

    it('is not registered when the feature flag is off', async () => {
      await expect(loadStep(false)).resolves.toBeUndefined();
    });
  });
});
