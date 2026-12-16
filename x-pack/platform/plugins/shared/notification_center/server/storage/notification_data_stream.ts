/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The append-only data stream backing the Notification Center.
 *
 * Elasticsearch owns it end to end: the `SystemDataStreamDescriptor` registered by the ES Kibana
 * module (`kibana-notifications.json`) carries the mappings, the lifecycle and the settings, and
 * creates the stream on the first write. Kibana registers nothing — a definition here could only
 * drift from the descriptor or, worse, win over it for a non-system name.
 *
 * `profile_uid` and `space_ids` are mapped as `keyword`, which is what makes the at-user and
 * per-space `term` filters match. `sender.id` and `sender.name` are keywords too. `dynamic` is
 * false, so a field that is not in that template is stored but not queryable.
 */
export const NOTIFICATION_DATA_STREAM_NAME = '.kibana-notifications' as const;

/**
 * The retention the descriptor enforces, mirrored as the ceiling the cleanup task's per-severity
 * TTLs must stay under. Changing it means changing `kibana-notifications.json` in Elasticsearch.
 */
export const NOTIFICATION_DATA_RETENTION = '180d' as const;
