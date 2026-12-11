/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createInferenceRequestError } from '@kbn/inference-common';
import {
  NIGHTSHIFT_RECOMMENDED_MODELS,
  NightshiftModelNotFoundError,
  NightshiftNoModelAvailableError,
} from '@kbn/significant-events-schema';
import {
  resolveNightshiftModel,
  type ResolveNightshiftModelOptions,
} from './resolve_nightshift_model';

type ResolverInputOverrides = Partial<
  Pick<ResolveNightshiftModelOptions, 'step' | 'requestedId' | 'roundConnectorId' | 'onFallback'>
>;

const notFound = () => createInferenceRequestError('not found', 404);

describe('resolveNightshiftModel', () => {
  let validateConnector: jest.MockedFunction<ResolveNightshiftModelOptions['validateConnector']>;
  let getConfiguredModels: jest.MockedFunction<
    ResolveNightshiftModelOptions['getConfiguredModels']
  >;
  let isDefaultConnectorOnly: jest.MockedFunction<
    ResolveNightshiftModelOptions['isDefaultConnectorOnly']
  >;

  const resolve = (overrides: ResolverInputOverrides = {}) =>
    resolveNightshiftModel({
      step: 'discovery',
      validateConnector,
      getConfiguredModels,
      isDefaultConnectorOnly,
      ...overrides,
    });

  beforeEach(() => {
    validateConnector = jest.fn(async (connectorId) => ({ connectorId }));
    getConfiguredModels = jest.fn(async () => ['configured-model', 'fallback-model']);
    isDefaultConnectorOnly = jest.fn(async () => false);
  });

  describe('overrides', () => {
    it('uses the first configured model when the requested id is blank', async () => {
      await expect(resolve({ requestedId: '   ' })).resolves.toBe('configured-model');
      expect(validateConnector).not.toHaveBeenCalled();
      expect(isDefaultConnectorOnly).not.toHaveBeenCalled();
    });

    it('uses a strict requested id', async () => {
      await expect(resolve({ requestedId: ' requested-model ' })).resolves.toBe('requested-model');
      expect(validateConnector).toHaveBeenCalledWith('requested-model');
      expect(getConfiguredModels).not.toHaveBeenCalled();
    });

    it('returns the canonical id for a strict alias', async () => {
      validateConnector.mockResolvedValue({ connectorId: 'endpoint-E' });

      await expect(resolve({ requestedId: 'alias-A' })).resolves.toBe('endpoint-E');
    });

    it('gives a strict requested id precedence over a round connector id', async () => {
      await expect(
        resolve({ requestedId: 'requested-model', roundConnectorId: 'round-model' })
      ).resolves.toBe('requested-model');
      expect(validateConnector.mock.calls).toEqual([['requested-model']]);
    });

    it('uses the round connector id when the requested id is blank', async () => {
      await expect(resolve({ requestedId: '   ', roundConnectorId: 'round-model' })).resolves.toBe(
        'round-model'
      );
      expect(validateConnector.mock.calls).toEqual([['round-model']]);
    });

    it('throws a named error when a strict requested id is not found', async () => {
      validateConnector.mockRejectedValue(notFound());

      await expect(resolve({ requestedId: 'missing-model' })).rejects.toEqual(
        new NightshiftModelNotFoundError('missing-model')
      );
      expect(getConfiguredModels).not.toHaveBeenCalled();
    });

    it('calls onFallback and uses the configured model when a round model is not found', async () => {
      validateConnector.mockRejectedValue(notFound());
      const onFallback = jest.fn();

      await expect(resolve({ roundConnectorId: 'removed-round-model', onFallback })).resolves.toBe(
        'configured-model'
      );
      expect(onFallback).toHaveBeenCalledWith(
        new NightshiftModelNotFoundError('removed-round-model')
      );
    });

    it.each([
      ['an inference request error with another status', createInferenceRequestError('no', 403)],
      ['another kind of error', new Error('lookup failed')],
    ])('rethrows %s from a round connector lookup', async (_description, error) => {
      validateConnector.mockRejectedValue(error);
      const onFallback = jest.fn();

      await expect(resolve({ roundConnectorId: 'round-model', onFallback })).rejects.toBe(error);
      expect(onFallback).not.toHaveBeenCalled();
    });
  });

  describe('default connector only', () => {
    beforeEach(() => {
      isDefaultConnectorOnly.mockResolvedValue(true);
      getConfiguredModels.mockResolvedValue(['platform-default']);
    });

    it.each([
      ['requested', { requestedId: 'requested-model' }],
      ['round', { roundConnectorId: 'round-model' }],
    ])('ignores a %s model and uses the platform default', async (_kind, overrides) => {
      const onFallback = jest.fn();

      await expect(resolve({ ...overrides, onFallback })).resolves.toBe('platform-default');
      expect(validateConnector).not.toHaveBeenCalled();
      expect(onFallback).toHaveBeenCalledWith(expect.any(Error));
    });

    it('throws when no platform default is set', async () => {
      getConfiguredModels.mockResolvedValue([]);

      await expect(resolve({ requestedId: 'requested-model' })).rejects.toEqual(
        new NightshiftNoModelAvailableError('discovery')
      );
    });
  });

  describe('configured models', () => {
    it('throws a named error when no configured model exists', async () => {
      getConfiguredModels.mockResolvedValue([]);

      await expect(resolve()).rejects.toEqual(new NightshiftNoModelAvailableError('discovery'));
    });

    it('uses the first available code-owned model when the feature is not registered', async () => {
      getConfiguredModels.mockResolvedValue(undefined);
      const [firstModel, secondModel] = NIGHTSHIFT_RECOMMENDED_MODELS.investigation;
      validateConnector.mockImplementation(async (connectorId) => {
        if (connectorId === firstModel) {
          throw notFound();
        }
        return { connectorId };
      });

      await expect(resolve({ step: 'investigation' })).resolves.toBe(secondModel);
      expect(validateConnector.mock.calls).toEqual([[firstModel], [secondModel]]);
    });

    it('throws a named error when no code-owned model exists', async () => {
      getConfiguredModels.mockResolvedValue(undefined);
      validateConnector.mockRejectedValue(notFound());

      await expect(resolve()).rejects.toEqual(new NightshiftNoModelAvailableError('discovery'));
      expect(validateConnector).toHaveBeenCalledTimes(
        NIGHTSHIFT_RECOMMENDED_MODELS.discovery.length
      );
    });

    it('rethrows a failure to read the configured models', async () => {
      const error = new Error('could not read the feature settings');
      getConfiguredModels.mockRejectedValue(error);

      await expect(resolve()).rejects.toBe(error);
    });
  });
});
