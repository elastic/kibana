/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createESQLCustomIndicator, createSLO } from './fixtures/slo';
import { ManageSLO } from './manage_slo';
import {
  createSLORepositoryMock,
  createSummaryTransformManagerMock,
  createTransformManagerMock,
} from './mocks';
import type { SLODefinitionRepository } from './slo_definition_repository';
import type { ITransformManager } from './transform_manager';

describe('ManageSLO', () => {
  let mockRepository: jest.Mocked<SLODefinitionRepository>;
  let mockTransformManager: jest.Mocked<ITransformManager>;
  let mockSummaryTransformManager: jest.Mocked<ITransformManager>;
  let manageSLO: ManageSLO;

  beforeEach(() => {
    mockRepository = createSLORepositoryMock();
    mockTransformManager = createTransformManagerMock();
    mockSummaryTransformManager = createSummaryTransformManagerMock();

    manageSLO = new ManageSLO(
      mockRepository,
      mockTransformManager,
      mockSummaryTransformManager,
      'some-user-id'
    );
  });

  describe('Enable', () => {
    it('does nothing when slo is already enabled', async () => {
      const slo = createSLO({ enabled: true });
      mockRepository.findById.mockResolvedValue(slo);

      await manageSLO.enable(slo.id);

      expect(mockTransformManager.start).not.toHaveBeenCalled();
      expect(mockSummaryTransformManager.start).not.toHaveBeenCalled();
      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('enables the slo when disabled', async () => {
      const slo = createSLO({ id: 'irrelevant', enabled: false });
      mockRepository.findById.mockResolvedValue(slo);

      await manageSLO.enable(slo.id);

      expect(mockTransformManager.start).toMatchSnapshot();
      expect(mockSummaryTransformManager.start).toMatchSnapshot();
      expect(mockRepository.update).toHaveBeenCalledWith(
        expect.objectContaining({ enabled: true })
      );
    });
  });

  describe('ES|QL indicator', () => {
    it('enables the slo without starting a rollup transform', async () => {
      const slo = createSLO({ enabled: false, indicator: createESQLCustomIndicator() });
      mockRepository.findById.mockResolvedValue(slo);

      await manageSLO.enable(slo.id);

      expect(mockTransformManager.start).not.toHaveBeenCalled();
      expect(mockSummaryTransformManager.start).toHaveBeenCalled();
      expect(mockRepository.update).toHaveBeenCalledWith(
        expect.objectContaining({ enabled: true })
      );
    });

    it('disables the slo without stopping a rollup transform', async () => {
      const slo = createSLO({ enabled: true, indicator: createESQLCustomIndicator() });
      mockRepository.findById.mockResolvedValue(slo);

      await manageSLO.disable(slo.id);

      expect(mockTransformManager.stop).not.toHaveBeenCalled();
      expect(mockSummaryTransformManager.stop).toHaveBeenCalled();
      expect(mockRepository.update).toHaveBeenCalledWith(
        expect.objectContaining({ enabled: false })
      );
    });
  });

  describe('Disable', () => {
    it('does nothing when slo is already disabled', async () => {
      const slo = createSLO({ enabled: false });
      mockRepository.findById.mockResolvedValue(slo);

      await manageSLO.disable(slo.id);

      expect(mockTransformManager.stop).not.toHaveBeenCalled();
      expect(mockSummaryTransformManager.stop).not.toHaveBeenCalled();
      expect(mockRepository.update).not.toHaveBeenCalled();
    });

    it('disables the slo when enabled', async () => {
      const slo = createSLO({ id: 'irrelevant', enabled: true });
      mockRepository.findById.mockResolvedValue(slo);

      await manageSLO.disable(slo.id);

      expect(mockTransformManager.stop).toMatchSnapshot();
      expect(mockSummaryTransformManager.stop).toMatchSnapshot();
      expect(mockRepository.update).toHaveBeenCalledWith(
        expect.objectContaining({ enabled: false })
      );
    });
  });
});
