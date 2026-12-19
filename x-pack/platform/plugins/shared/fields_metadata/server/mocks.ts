/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFieldsMetadataClientMock } from './services/fields_metadata/fields_metadata_client.mock';
import {
  createFieldsMetadataServiceSetupMock,
  createFieldsMetadataServiceStartMock,
} from './services/fields_metadata/fields_metadata_service.mock';
import type { FieldsMetadataServerSetup, FieldsMetadataServerStart } from './types';

const createFieldsMetadataServerSetupMock = (): jest.Mocked<FieldsMetadataServerSetup> => ({
  registerIntegrationFieldsExtractor:
    createFieldsMetadataServiceSetupMock().registerIntegrationFieldsExtractor,
  registerIntegrationListExtractor:
    createFieldsMetadataServiceSetupMock().registerIntegrationListExtractor,
  registerStreamsFieldsExtractor:
    createFieldsMetadataServiceSetupMock().registerStreamsFieldsExtractor,
});

const createFieldsMetadataServerStartMock = (): jest.Mocked<FieldsMetadataServerStart> => ({
  getClient: createFieldsMetadataServiceStartMock().getClient,
  findSemanticDefinitions: jest.fn().mockReturnValue({ definitions: [] }),
});

export const fieldsMetadataPluginServerMock = {
  createSetupContract: createFieldsMetadataServerSetupMock,
  createStartContract: createFieldsMetadataServerStartMock,
  createFieldsMetadataClientMock,
};
