/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IToasts } from './toasts/toasts_api';
import type { NotificationCoordinator } from './notification_coordinator';
import type { FeedbackStart } from './feedback/feedback_api';
import type { ToursStart } from './tours/tours_api';
import type { ScreenReaderStart } from './screen_reader/screen_reader_api';

/**
 * {@link IToasts}
 * @public
 */
export type ToastsSetup = IToasts;

/**
 * {@link IToasts}
 * @public
 */
export type ToastsStart = IToasts;

/** @public */
export interface NotificationsSetup {
  /** {@link ToastsSetup} */
  toasts: ToastsSetup;
  /**
   * {@link NotificationCoordinator}
   */
  coordinator: NotificationCoordinator;
}

/** @public */
export interface NotificationsStart {
  /** {@link ToastsStart} */
  toasts: ToastsStart;
  showErrorDialog: (options: { title: string; error: Error }) => void;
  /**
   * Controls visibility of feedback elements
   * @public
   */
  feedback: FeedbackStart;

  /**
   * Controls visibility of guided tours
   * @public
   */
  tours: ToursStart;

  /**
   * Announces messages to screen reader users
   * @public
   */
  screenReader: ScreenReaderStart;
}
