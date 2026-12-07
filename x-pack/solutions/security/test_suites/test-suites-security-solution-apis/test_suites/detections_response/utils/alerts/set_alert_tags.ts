/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  external_api_detection_engine_AlertTagIds as AlertTagIds,
  external_api_detection_engine_SetAlertTagsRequestBodyInput as SetAlertTagsRequestBodyInput,
} from '@kbn/security-solution-detection-common';

export const setAlertTags = ({
  tagsToAdd,
  tagsToRemove,
  ids,
}: {
  tagsToAdd: string[];
  tagsToRemove: string[];
  ids: AlertTagIds;
}): SetAlertTagsRequestBodyInput => ({
  tags: {
    tags_to_add: tagsToAdd,
    tags_to_remove: tagsToRemove,
  },
  ids,
});
