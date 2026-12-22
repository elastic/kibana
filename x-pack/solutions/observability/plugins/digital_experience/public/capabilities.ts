/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Capabilities } from '@kbn/core/public';
import { DIGITAL_EXPERIENCE_FEATURE_ID, DIGITAL_EXPERIENCE_UI_PRIVILEGES } from '../common/feature';

/**
 * Also requires APM access because the Classic RUM data is read through its routes; drop that check
 * (and the feature's `privilegesTooltip`) once Digital Experience no longer reads Classic RUM.
 */
export const hasDigitalExperienceAccess = (capabilities: Capabilities): boolean =>
  Boolean(capabilities[DIGITAL_EXPERIENCE_FEATURE_ID]?.show && capabilities.apm?.show);

/** Whether the user can create short URLs, a sub-feature privilege that `all` includes. */
export const canCreateShortUrl = (capabilities: Capabilities): boolean =>
  Boolean(
    capabilities[DIGITAL_EXPERIENCE_FEATURE_ID]?.[DIGITAL_EXPERIENCE_UI_PRIVILEGES.createShortUrl]
  );

/**
 * Whether the user can choose the remote clusters the space searches, a sub-feature privilege that
 * `all` includes.
 */
export const canManageRemoteClusters = (capabilities: Capabilities): boolean =>
  Boolean(
    capabilities[DIGITAL_EXPERIENCE_FEATURE_ID]?.[
      DIGITAL_EXPERIENCE_UI_PRIVILEGES.manageRemoteClusters
    ]
  );

/** Whether the user can save, update and delete the views of the space, granted with `all`. */
export const canSaveViews = (capabilities: Capabilities): boolean =>
  Boolean(capabilities[DIGITAL_EXPERIENCE_FEATURE_ID]?.[DIGITAL_EXPERIENCE_UI_PRIVILEGES.save]);

/** Whether the user can change an application's Apdex threshold, granted with `all`. */
export const canSetApdexThreshold = (capabilities: Capabilities): boolean =>
  Boolean(capabilities[DIGITAL_EXPERIENCE_FEATURE_ID]?.[DIGITAL_EXPERIENCE_UI_PRIVILEGES.save]);

/**
 * Whether the user has Digital Experience `all` (save), which permits stopping (disabling) and
 * deleting existing scheduled reports even without Actions connector privileges.
 */
export const canManageReports = (capabilities: Capabilities): boolean =>
  Boolean(capabilities[DIGITAL_EXPERIENCE_FEATURE_ID]?.[DIGITAL_EXPERIENCE_UI_PRIVILEGES.save]);

/**
 * Whether the user can create, edit, enable, and run scheduled reports: requires Digital
 * Experience `all` (save) plus Actions read/execute to list and execute email connectors.
 */
export const canScheduleReports = (capabilities: Capabilities): boolean =>
  Boolean(
    canManageReports(capabilities) && capabilities.actions?.show && capabilities.actions?.execute
  );

/** Whether the user can create connectors, which scheduling a report lets them do without leaving. */
export const canCreateConnectors = (capabilities: Capabilities): boolean =>
  Boolean(capabilities.actions?.save);
