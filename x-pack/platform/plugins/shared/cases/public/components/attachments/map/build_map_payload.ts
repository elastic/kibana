/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MapsStartApi } from '@kbn/maps-plugin/public';
import { MAP_ATTACHMENT_TYPE, MAP_SO_TYPE } from '../../../../common/constants';
import type {
  MapAttributesSnapshot,
  MapAttachmentPayload,
} from '../../../../common/types/domain/attachment/map/v2';
import { fitsSnapshotBudget } from '../common/saved_object/helpers';

export type MapPayload = Omit<MapAttachmentPayload, 'owner'>;

const fetchMapAttributes = async (
  maps: MapsStartApi | undefined,
  id: string
): Promise<MapAttributesSnapshot | undefined> => {
  if (!maps) {
    return undefined;
  }
  try {
    const attributes = (await maps.getMap(id)) as MapAttributesSnapshot | undefined;
    return attributes && fitsSnapshotBudget(attributes) ? attributes : undefined;
  } catch {
    return undefined;
  }
};

export const buildMapPayload = async ({
  maps,
  id,
  title,
}: {
  maps: MapsStartApi | undefined;
  id: string;
  title: string;
}): Promise<MapPayload> => {
  const attributes = await fetchMapAttributes(maps, id);
  return {
    type: MAP_ATTACHMENT_TYPE,
    attachmentId: id,
    metadata: { title, soType: MAP_SO_TYPE },
    ...(attributes ? { data: { attributes } } : {}),
  };
};
