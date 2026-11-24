/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The bell is mounted from `start` when `notificationCenter.uiEnabled` is on
 * and the space grants the Notification Center `show` privilege.
 */
export type NotificationCenterPublicSetup = Record<string, never>;

export type NotificationCenterPublicStart = Record<string, never>;
