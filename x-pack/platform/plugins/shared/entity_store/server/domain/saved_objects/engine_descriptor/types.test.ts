/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ModelVersionIdentifier,
  SavedObjectsFullModelVersion,
} from '@kbn/core-saved-objects-server';
import { EngineDescriptorType } from './types';

const descriptorOfType = (type: string) => ({
  type,
  status: 'installing',
  logExtractionState: {
    checkpointTimestamp: null,
    paginationId: null,
    lastExecutionTimestamp: null,
    sliceEndTimestamp: null,
  },
  error: null,
  versionState: { version: 2, state: 'running', isMigratedFromV1: false },
});

const createSchema = (version: ModelVersionIdentifier) => {
  const { modelVersions } = EngineDescriptorType;
  if (!modelVersions || typeof modelVersions === 'function') {
    throw new Error('EngineDescriptorType must declare its model versions as a map');
  }
  const { schemas } = modelVersions[version] as SavedObjectsFullModelVersion;
  return schemas.create;
};

describe('EngineDescriptorType model versions', () => {
  it.each(['user', 'host', 'service', 'generic', 'ai_agent'])(
    'version 13 accepts a %s engine descriptor',
    (type) => {
      expect(() => createSchema('13').validate(descriptorOfType(type))).not.toThrow();
    }
  );

  it('version 12 rejects an ai_agent engine descriptor', () => {
    expect(() => createSchema('12').validate(descriptorOfType('ai_agent'))).toThrow(
      /attributes.type|type/
    );
  });

  it('version 13 still rejects an unknown entity type', () => {
    expect(() => createSchema('13').validate(descriptorOfType('mcp_server'))).toThrow();
  });
});
