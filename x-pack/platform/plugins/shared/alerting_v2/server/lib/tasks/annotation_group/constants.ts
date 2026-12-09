/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const ANNOTATION_GROUP_TASK_TYPE = 'alerting_v2:annotation_group' as const;
export const ANNOTATION_GROUP_TASK_ID = 'alerting_v2:annotation_group:1.0.8' as const;
export const ANNOTATION_GROUP_TASK_INTERVAL = '30m';
export const ANNOTATION_GROUP_TASK_TIMEOUT = '5m';

/** Saved object type of an annotation library group, registered by the event annotation plugin. */
export const EVENT_ANNOTATION_GROUP_SAVED_OBJECT_TYPE = 'event-annotation-group' as const;

/**
 * The group type is multi-namespace, so saved object IDs are global, not per space: creating
 * the same ID in a second space conflicts with the first. Each space therefore gets its own ID.
 */
export const getAnnotationGroupSavedObjectId = (spaceId: string): string =>
  `alerting-v2-alert-episodes-${spaceId}`;
