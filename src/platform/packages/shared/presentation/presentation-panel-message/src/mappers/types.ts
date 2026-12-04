/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ApplicationStart } from '@kbn/core-application-browser';
import type { PanelMessageProps } from '../types';

/** Services a mapper can use to offer actions. Without them, mappers omit actions that need them. */
export interface PanelMessageContext {
  readonly application?: Pick<ApplicationStart, 'capabilities' | 'getUrlForApp' | 'navigateToApp'>;
}

/** Returns the panel message for an error it recognizes, or undefined to let the next mapper try. */
export type PanelMessageMapper = (
  error: Error,
  context?: PanelMessageContext
) => PanelMessageProps | undefined;
