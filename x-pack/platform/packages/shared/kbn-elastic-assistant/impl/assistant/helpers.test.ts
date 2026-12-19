/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getDefaultConnector, getOptionalRequestParams } from './helpers';
import type { AIConnector } from '../connectorland/connector_selector';
import { OpenAiProviderType } from '../connectorland/helpers';
import { createMockActionConnector } from '@kbn/alerts-ui-shared/src/common/test_utils/connector.mock';

describe('helpers', () => {
  describe('getDefaultConnector', () => {
    const firstConnector: AIConnector = createMockActionConnector({
      actionTypeId: '.bedrock',
      secrets: {},
      id: 'c5f91dc0-2197-11ee-aded-897192c5d6f5',
      name: 'Bedrock',
      config: {},
    });

    const openAiConnector: AIConnector = {
      ...firstConnector,
      id: 'c7f91dc0-2197-11ee-aded-897192c5d633',
      name: 'OpenAI',
      actionTypeId: '.gen-ai',
      apiProvider: OpenAiProviderType.OpenAi,
    };

    it('should return undefined if connectors array is undefined', () => {
      expect(getDefaultConnector(undefined)).toBeUndefined();
    });

    it('should return undefined if connectors array is empty', () => {
      expect(getDefaultConnector([])).toBeUndefined();
    });

    it('should return the first connector, keeping the order of the list from the server', () => {
      const connectors: AIConnector[] = [firstConnector, openAiConnector];

      expect(getDefaultConnector(connectors)).toBe(firstConnector);
    });

    it('should not prefer an OpenAI connector over an earlier one', () => {
      const connectors: AIConnector[] = [firstConnector, openAiConnector];

      expect(getDefaultConnector(connectors)).not.toBe(openAiConnector);
    });

    it('should skip connectors that are missing secrets', () => {
      const missingSecrets: AIConnector = { ...firstConnector, isMissingSecrets: true };

      expect(getDefaultConnector([missingSecrets, openAiConnector])).toBe(openAiConnector);
    });

    it('should return undefined if every connector is missing secrets', () => {
      const missingSecrets: AIConnector = { ...firstConnector, isMissingSecrets: true };

      expect(getDefaultConnector([missingSecrets])).toBeUndefined();
    });
  });

  describe('getOptionalRequestParams', () => {
    it('should return the optional request params when alerts is true', () => {
      const params = {
        alertsIndexPattern: 'indexPattern',
        size: 10,
      };

      const result = getOptionalRequestParams(params);

      expect(result).toEqual({
        alertsIndexPattern: 'indexPattern',
        size: 10,
      });
    });
  });
});
