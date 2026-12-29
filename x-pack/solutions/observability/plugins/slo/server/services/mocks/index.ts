/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ResourceInstaller } from '../resource_installer';
import type { BurnRatesClient } from '../burn_rates_client';
import type { CompositeSLORepository } from '../composites/composite_slo_repository';
import type { SLODefinitionRepository } from '../slo_definition_repository';
import type { SLOSettingsRepository } from '../slo_settings_repository';
import type { SLOTemplateRepository } from '../slo_template_repository';
import type { SummaryClient } from '../summary_client';
import type { SummarySearchClient } from '../summary_search_client/types';
import type { ITransformManager } from '../transform_manager';

const createResourceInstallerMock = (): jest.Mocked<ResourceInstaller> => {
  return {
    install: jest.fn(),
    installRoundingSchedule: jest.fn(),
  };
};

const createTransformManagerMock = (): jest.Mocked<ITransformManager> => {
  return {
    install: jest.fn(),
    uninstall: jest.fn(),
    start: jest.fn(),
    stop: jest.fn(),
    inspect: jest.fn(),
    getVersion: jest.fn(),
  };
};

const createSummaryTransformManagerMock = createTransformManagerMock;

const createSLODefinitionRepositoryMock = (): jest.Mocked<SLODefinitionRepository> => {
  return {
    create: jest.fn(),
    update: jest.fn(),
    findById: jest.fn(),
    findAllByIds: jest.fn(),
    deleteById: jest.fn(),
    search: jest.fn(),
    tagCounts: jest.fn(),
  };
};

const createSLOSettingsRepositoryMock = (): jest.Mocked<SLOSettingsRepository> => {
  return {
    get: jest.fn(),
    save: jest.fn(),
  };
};

const createSummaryClientMock = (): jest.Mocked<SummaryClient> => {
  return {
    computeSummary: jest.fn(),
    computeSummaries: jest.fn(),
  };
};

const createSummarySearchClientMock = (): jest.Mocked<SummarySearchClient> => {
  return {
    search: jest.fn(),
  };
};

const createBurnRatesClientMock = (): jest.Mocked<BurnRatesClient> => {
  return {
    calculate: jest.fn(),
    calculateBatch: jest.fn(),
  };
};

const createCompositeSLORepositoryMock = (): jest.Mocked<CompositeSLORepository> => {
  return {
    create: jest.fn(),
    update: jest.fn(),
    findById: jest.fn(),
    findAllByIds: jest.fn(),
    deleteById: jest.fn(),
    tagCounts: jest.fn(),
  };
};

const createSLOTemplateRepositoryMock = (): jest.Mocked<SLOTemplateRepository> => {
  return {
    findById: jest.fn(),
    search: jest.fn(),
    tags: jest.fn(),
  };
};

export {
  createResourceInstallerMock,
  createTransformManagerMock,
  createSummaryTransformManagerMock,
  createSLODefinitionRepositoryMock as createSLORepositoryMock,
  createSLOSettingsRepositoryMock,
  createSLOTemplateRepositoryMock,
  createSummaryClientMock,
  createSummarySearchClientMock,
  createBurnRatesClientMock,
  createCompositeSLORepositoryMock,
};
