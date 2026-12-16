/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { SavedObjectsType } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import {
  MAX_SELECTED_REMOTE_CLUSTERS,
  REMOTE_CLUSTER_NAME_MAX_LENGTH,
  REMOTE_CLUSTER_NAME_PATTERN,
} from '../../common/indices';

export const SETTINGS_SO_TYPE = 'digital-experience-settings';
/** The only object of the type in a space, which the type's namespace makes unique. */
export const SETTINGS_SO_ID = 'digital-experience-settings';

const settingsAttributesV1 = schema.object({
  useAllRemoteClusters: schema.boolean(),
  // The names go into every view's index expression, so the object itself only holds valid ones,
  // whoever writes it.
  selectedRemoteClusters: schema.arrayOf(
    schema.string({
      minLength: 1,
      maxLength: REMOTE_CLUSTER_NAME_MAX_LENGTH,
      validate: (name) =>
        REMOTE_CLUSTER_NAME_PATTERN.test(name)
          ? undefined
          : `[${name}] is not a valid remote cluster name`,
    }),
    { maxSize: MAX_SELECTED_REMOTE_CLUSTERS }
  ),
});

/** What a space's settings of Digital Experience hold, as the routes read it. */
export const settingsAttributesSchema = settingsAttributesV1.extends({}, { unknowns: 'ignore' });

/**
 * The settings of Digital Experience in a space: which remote clusters its views search. Read by
 * id only, so no field is mapped.
 */
export const settingsSavedObjectType: SavedObjectsType = {
  name: SETTINGS_SO_TYPE,
  hidden: false,
  // Only the plugin's routes write it, as the user with the privilege, so the saved objects API
  // does not expose it.
  hiddenFromHttpApis: true,
  namespaceType: 'single',
  management: {
    displayName: i18n.translate('xpack.digitalExperience.savedObject.settings.displayName', {
      defaultMessage: 'Digital Experience settings',
    }),
    getTitle: () =>
      i18n.translate('xpack.digitalExperience.savedObject.settings.title', {
        defaultMessage: 'Digital Experience settings',
      }),
    importableAndExportable: false,
  },
  mappings: { dynamic: false, properties: {} },
  modelVersions: {
    1: {
      changes: [],
      schemas: {
        forwardCompatibility: settingsAttributesSchema,
        create: settingsAttributesV1,
      },
    },
  },
};
