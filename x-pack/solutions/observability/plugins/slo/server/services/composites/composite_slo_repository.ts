/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import type { Logger } from '@kbn/core/server';
import { compositeSloDefinitionSchema, storedCompositeSloDefinitionSchema } from '@kbn/slo-schema';
import type {
  CompositeSLODefinition,
  StoredCompositeSLODefinition,
  TagCount,
} from '../../domain/models';
import { SLOIdConflict, SLONotFound } from '../../errors';
import { SO_SLO_COMPOSITE_TYPE } from '../../saved_objects';
import { findSavedObjectTagCounts } from '../utils/find_saved_object_tag_counts';
import { findSavedObjectsByAttributeIds } from '../utils/find_saved_objects_by_attribute_ids';

export interface CompositeSLORepository {
  create(compositeSlo: CompositeSLODefinition): Promise<CompositeSLODefinition>;
  update(compositeSlo: CompositeSLODefinition): Promise<CompositeSLODefinition>;
  findById(id: string): Promise<CompositeSLODefinition>;
  findAllByIds(ids: string[]): Promise<CompositeSLODefinition[]>;
  deleteById(id: string): Promise<void>;
  tagCounts(): Promise<TagCount[]>;
}

/** Decodes a stored composite SLO, or returns undefined when it is invalid. */
export const parseStoredCompositeSLO = (
  stored: StoredCompositeSLODefinition
): CompositeSLODefinition | undefined => {
  const result = compositeSloDefinitionSchema.safeParse(stored);
  return result.success ? result.data : undefined;
};

export class DefaultCompositeSLORepository implements CompositeSLORepository {
  constructor(
    private soClient: SavedObjectsClientContract,
    private logger: Logger
  ) {}

  async create(compositeSlo: CompositeSLODefinition): Promise<CompositeSLODefinition> {
    const [existingSavedObject] = await this.findSavedObjects([compositeSlo.id]);

    if (existingSavedObject !== undefined) {
      throw new SLOIdConflict(`Composite SLO [${compositeSlo.id}] already exists`);
    }

    const toStore = storedCompositeSloDefinitionSchema.encode(compositeSlo);
    await this.soClient.create<StoredCompositeSLODefinition>(SO_SLO_COMPOSITE_TYPE, toStore);

    return compositeSlo;
  }

  async update(compositeSlo: CompositeSLODefinition): Promise<CompositeSLODefinition> {
    const [existingSavedObject] = await this.findSavedObjects([compositeSlo.id]);

    if (existingSavedObject === undefined) {
      throw new SLONotFound(`Composite SLO [${compositeSlo.id}] not found`);
    }

    const toStore = storedCompositeSloDefinitionSchema.encode(compositeSlo);
    await this.soClient.create<StoredCompositeSLODefinition>(SO_SLO_COMPOSITE_TYPE, toStore, {
      id: existingSavedObject.id,
      overwrite: true,
    });

    return compositeSlo;
  }

  async findById(id: string): Promise<CompositeSLODefinition> {
    const [savedObject] = await this.findSavedObjects([id]);

    if (savedObject === undefined) {
      throw new SLONotFound(`Composite SLO [${id}] not found`);
    }

    const compositeSlo = this.toCompositeSLO(savedObject.attributes);
    if (compositeSlo === undefined) {
      throw new Error('Invalid stored composite SLO');
    }

    return compositeSlo;
  }

  async findAllByIds(ids: string[]): Promise<CompositeSLODefinition[]> {
    const savedObjects = await this.findSavedObjects(ids);

    return savedObjects.map((so) => this.toCompositeSLO(so.attributes)).filter(this.isCompositeSLO);
  }

  async deleteById(id: string): Promise<void> {
    const [savedObject] = await this.findSavedObjects([id]);

    if (savedObject === undefined) {
      throw new SLONotFound(`Composite SLO [${id}] not found`);
    }

    await this.soClient.delete(SO_SLO_COMPOSITE_TYPE, savedObject.id);
  }

  async tagCounts(): Promise<TagCount[]> {
    return await findSavedObjectTagCounts(this.soClient, SO_SLO_COMPOSITE_TYPE, 1000);
  }

  private findSavedObjects(ids: string[]) {
    return findSavedObjectsByAttributeIds<StoredCompositeSLODefinition>(
      this.soClient,
      SO_SLO_COMPOSITE_TYPE,
      ids
    );
  }

  private toCompositeSLO(stored: StoredCompositeSLODefinition): CompositeSLODefinition | undefined {
    const compositeSlo = parseStoredCompositeSLO(stored);

    if (compositeSlo === undefined) {
      this.logger.debug(`Invalid stored composite SLO with ID [${stored.id}]`);
    }

    return compositeSlo;
  }

  private isCompositeSLO(slo: CompositeSLODefinition | undefined): slo is CompositeSLODefinition {
    return slo !== undefined;
  }
}
