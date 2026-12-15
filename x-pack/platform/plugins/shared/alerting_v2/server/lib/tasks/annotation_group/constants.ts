/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Id of the task that used to keep the annotation groups up to date. The groups are now installed
 * once on start; the task is only removed if an earlier start scheduled it.
 */
export const LEGACY_ANNOTATION_GROUP_TASK_ID = 'alerting_v2:annotation_group:1.0.11' as const;

/** Saved object type of an annotation library group, registered by the event annotation plugin. */
export const EVENT_ANNOTATION_GROUP_SAVED_OBJECT_TYPE = 'event-annotation-group' as const;

/** One group per space: saved object IDs of this multi-namespace type are global. */
export { getAlertEpisodesGroupId as getAnnotationGroupSavedObjectId } from '../../../../common/alert_episode_annotations';
