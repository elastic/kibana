/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { AppLeaveActionType } from './src/app_leave';
export type {
  AppLeaveAction,
  AppLeaveActionFactory,
  AppLeaveConfirmAction,
  AppLeaveDefaultAction,
  AppLeaveHandler,
} from './src/app_leave';
export type { AppMount, AppMountParameters, AppUnmount } from './src/app_mount';
export type {
  App,
  AppDeepLink,
  AppDeepLinkLocations,
  PublicAppInfo,
  AppNavOptions,
  PublicAppDeepLinkInfo,
  AppUpdater,
  AppUpdatableFields,
} from './src/application';
export { AppStatus } from './src/application';
export type {
  ApplicationSetup,
  ApplicationStart,
  ApplicationSecondaryStart,
  NavigateToAppOptions,
  NavigateToUrlOptions,
} from './src/contracts';
export type { ScopedHistory } from './src/scoped_history';
export type {
  AppSecondary,
  AppSecondaryMountParameters,
  OpenSecondaryAppOptions,
  PrimaryAppInfo,
  SecondaryAppInfo,
} from './src/secondary_app';
export { SECONDARY_APP_MIN_PANEL_WIDTH } from './src/secondary_app';
