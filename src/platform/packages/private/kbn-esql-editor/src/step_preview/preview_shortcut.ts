/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isMac } from '@kbn/shared-ux-utility';

/** The keys of the preview shortcut, in the order they are pressed. */
export const PREVIEW_SHORTCUT_KEYS: readonly string[] = [isMac ? '⌘' : 'CTRL', '⇧', 'Enter'];

/** The preview shortcut as one piece of text, for tooltips and hints. */
export const PREVIEW_SHORTCUT_LABEL = isMac ? '⌘⇧Enter' : 'Ctrl+Shift+Enter';
