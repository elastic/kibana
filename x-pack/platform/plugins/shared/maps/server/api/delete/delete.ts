/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
import { MAP_SAVED_OBJECT_TYPE } from '../../../common';

export async function deleteMap(savedObjectsClient: SavedObjectsClientContract, id: string) {
  await savedObjectsClient.delete(MAP_SAVED_OBJECT_TYPE, id);
}
