/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { SavedObjectsType } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import { v5 as uuidv5 } from 'uuid';
import {
  MAX_APDEX_THRESHOLD_MS,
  MIN_APDEX_THRESHOLD_MS,
  isValidApdexThresholdMs,
} from '../../common/apdex';

export const APPLICATION_SETTINGS_SO_TYPE = 'digital-experience-application-settings';

export const APPLICATION_SERVICE_NAME_MAX_LENGTH = 1024;

/** The uuid v5 namespace the ids of the application settings are derived under. */
const APPLICATION_SETTINGS_ID_NAMESPACE = '5d1b2f0e-7a3c-4c64-9f6e-3b8d2a9c41e7';

const DEFAULT_SPACE_ID = 'default';

/**
 * The id of an application's settings in a space (`undefined` is the default space). Core doesn't
 * prefix the ids of multi-namespace types with their space, so the space is part of the id.
 */
export const applicationSettingsId = (serviceName: string, namespace: string | undefined): string =>
  uuidv5(`${namespace ?? DEFAULT_SPACE_ID}:${serviceName}`, APPLICATION_SETTINGS_ID_NAMESPACE);

const applicationSettingsAttributesV1 = schema.object({
  serviceName: schema.string({ minLength: 1, maxLength: APPLICATION_SERVICE_NAME_MAX_LENGTH }),
  apdexThresholdMs: schema.number({
    min: MIN_APDEX_THRESHOLD_MS,
    max: MAX_APDEX_THRESHOLD_MS,
    validate: (value) =>
      isValidApdexThresholdMs(value) ? undefined : 'The Apdex threshold is a whole number of ms',
  }),
});

export interface ApplicationSettingsAttributes {
  serviceName: string;
  apdexThresholdMs: number;
}

/** What an application's settings hold, ignoring attributes a newer version added. */
export const applicationSettingsAttributesSchema = applicationSettingsAttributesV1.extends(
  {},
  { unknowns: 'ignore' }
);

/**
 * The settings of one application in a space, now its Apdex threshold. Read by id only, so no field
 * is mapped.
 */
export const applicationSettingsSavedObjectType: SavedObjectsType = {
  name: APPLICATION_SETTINGS_SO_TYPE,
  hidden: false,
  // Only the plugin's routes write it, as the user with the privilege.
  hiddenFromHttpApis: true,
  namespaceType: 'multiple-isolated',
  management: {
    displayName: i18n.translate(
      'xpack.digitalExperience.savedObject.applicationSettings.displayName',
      { defaultMessage: 'Digital Experience application settings' }
    ),
    getTitle: (savedObject) => String(savedObject.attributes.serviceName),
    importableAndExportable: false,
  },
  mappings: { dynamic: false, properties: {} },
  modelVersions: {
    1: {
      changes: [],
      schemas: {
        forwardCompatibility: applicationSettingsAttributesSchema,
        create: applicationSettingsAttributesV1,
      },
    },
  },
};
