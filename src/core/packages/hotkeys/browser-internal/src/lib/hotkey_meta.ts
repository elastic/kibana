/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RegisterableHotkey } from '@tanstack/hotkeys';
import type { HotkeyScope } from '@kbn/core-hotkeys-browser';

/**
 * What Kibana attaches to every `@tanstack/hotkeys` registration it makes, under `meta.kibana`.
 *
 * The manager's `registrations` store is the single source of truth for what is registered; this is
 * the part of a registration that the manager has no field for. Registrations without it were made
 * by someone else and are ignored by the service.
 *
 * Nothing in here changes after registration except by registering again. The manager compares
 * nested objects in `meta` by kind only, so replacing this object does not notify subscribers. A
 * field that has to change in place is a primitive directly on `meta` instead, like
 * {@link HotkeyMeta.kibanaUserDisabled}.
 *
 * @internal
 */
export interface KibanaHotkeyMeta {
  /** The Kibana hotkey id. The manager generates its own registration ids. */
  id: string;
  /** The chord or sequence the registering code declared, whatever the hotkey is bound to now. */
  declaredKeys: RegisterableHotkey;
  /** The tier the hotkey belongs to. */
  scope: HotkeyScope;
  appId?: string;
  featureId?: string;
  /** Whether users may turn off or rebind the hotkey, after applying accessibility rules. */
  editable: boolean;
}

declare module '@tanstack/hotkeys' {
  interface HotkeyMeta {
    /** Set by core's hotkeys service. */
    kibana?: KibanaHotkeyMeta;
    /** Whether the user turned the hotkey off. Set by core's hotkeys service. */
    kibanaUserDisabled?: boolean;
  }
}
