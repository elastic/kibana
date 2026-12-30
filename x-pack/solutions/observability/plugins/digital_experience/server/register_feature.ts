/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_APP_CATEGORIES } from '@kbn/core/server';
import type { FeaturesPluginSetup } from '@kbn/features-plugin/server';
import { i18n } from '@kbn/i18n';
import {
  CREATE_SHORT_URL_SUB_FEATURE_PRIVILEGE_ID,
  DIGITAL_EXPERIENCE_API_PRIVILEGES,
  DIGITAL_EXPERIENCE_FEATURE_ID,
  DIGITAL_EXPERIENCE_UI_PRIVILEGES,
  MANAGE_REMOTE_CLUSTERS_SUB_FEATURE_PRIVILEGE_ID,
  MANAGE_SESSIONS_SUB_FEATURE_PRIVILEGE_ID,
} from '../common/feature';
import { SAVED_VIEW_TYPE } from '../common/saved_views';
import { ALL_SESSIONS_INDEX_PATTERN } from '../common/sessions';
import {
  APPLICATION_SETTINGS_SO_TYPE,
  SESSIONS_SETTINGS_SO_TYPE,
  SETTINGS_SO_TYPE,
} from './saved_objects';

/** The saved object type of the share plugin's short URLs. */
const SHORT_URL_TYPE = 'url';

export const registerDigitalExperienceFeature = (features: FeaturesPluginSetup): void => {
  features.registerKibanaFeature({
    id: DIGITAL_EXPERIENCE_FEATURE_ID,
    name: i18n.translate('xpack.digitalExperience.featureRegistry.featureName', {
      defaultMessage: 'Digital experience',
    }),
    privilegesTooltip: i18n.translate('xpack.digitalExperience.featureRegistry.privilegesTooltip', {
      defaultMessage:
        'Digital experience reads its data through APM, so users also need the APM and User Experience feature privilege.',
    }),
    order: 8500,
    category: DEFAULT_APP_CATEGORIES.observability,
    app: [DIGITAL_EXPERIENCE_FEATURE_ID, 'kibana'],
    privileges: {
      all: {
        app: [DIGITAL_EXPERIENCE_FEATURE_ID, 'kibana'],
        api: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read, DIGITAL_EXPERIENCE_API_PRIVILEGES.manage],
        ui: [DIGITAL_EXPERIENCE_UI_PRIVILEGES.show, DIGITAL_EXPERIENCE_UI_PRIVILEGES.save],
        // Saving, updating and deleting the views of the space. Its settings are changed through
        // the sub-feature privilege that `all` includes.
        savedObject: {
          all: [SAVED_VIEW_TYPE, APPLICATION_SETTINGS_SO_TYPE],
          read: [SAVED_VIEW_TYPE, SETTINGS_SO_TYPE, APPLICATION_SETTINGS_SO_TYPE],
        },
      },
      read: {
        app: [DIGITAL_EXPERIENCE_FEATURE_ID, 'kibana'],
        api: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read],
        ui: [DIGITAL_EXPERIENCE_UI_PRIVILEGES.show],
        // Applying the views of the space and reading its settings, not changing them.
        savedObject: {
          all: [],
          read: [SAVED_VIEW_TYPE, SETTINGS_SO_TYPE, APPLICATION_SETTINGS_SO_TYPE],
        },
      },
    },
    subFeatures: [
      {
        name: i18n.translate('xpack.digitalExperience.featureRegistry.sessionsSubFeatureName', {
          defaultMessage: 'Sessions',
        }),
        // The summaries tasks, their settings and indices serve every space, so only grant this in
        // all spaces.
        requireAllSpaces: true,
        privilegesTooltip: i18n.translate(
          'xpack.digitalExperience.featureRegistry.sessionsSubFeatureTooltip',
          {
            defaultMessage:
              'Requires "*" (All spaces). Turning sessions back on also needs read on the OTel logs and traces in full, and write on the {sessionsIndex} indices.',
            values: { sessionsIndex: ALL_SESSIONS_INDEX_PATTERN },
          }
        ),
        privilegeGroups: [
          {
            groupType: 'independent',
            privileges: [
              {
                id: MANAGE_SESSIONS_SUB_FEATURE_PRIVILEGE_ID,
                name: i18n.translate(
                  'xpack.digitalExperience.featureRegistry.manageSessionsPrivilegeName',
                  { defaultMessage: 'Manage session summaries' }
                ),
                // Setting sessions up needs no Kibana privilege beyond read, only the index
                // privileges the task needs; this turns them off for everyone, and back on.
                includeIn: 'all',
                api: [DIGITAL_EXPERIENCE_API_PRIVILEGES.manageSessions],
                ui: [DIGITAL_EXPERIENCE_UI_PRIVILEGES.manageSessions],
                // The settings routes read and write the summaries tasks' settings as the user.
                savedObject: { all: [SESSIONS_SETTINGS_SO_TYPE], read: [] },
              },
            ],
          },
        ],
      },
      {
        name: i18n.translate('xpack.digitalExperience.featureRegistry.shortUrlsSubFeatureName', {
          defaultMessage: 'Short URLs',
        }),
        privilegeGroups: [
          {
            groupType: 'independent',
            privileges: [
              {
                id: CREATE_SHORT_URL_SUB_FEATURE_PRIVILEGE_ID,
                name: i18n.translate(
                  'xpack.digitalExperience.featureRegistry.createShortUrlPrivilegeName',
                  { defaultMessage: 'Create short URLs' }
                ),
                // Part of `all`, as in Discover and Dashboard, and taken off in a custom role.
                // Short URLs are saved objects of the space that other apps' links share.
                includeIn: 'all',
                ui: [DIGITAL_EXPERIENCE_UI_PRIVILEGES.createShortUrl],
                savedObject: { all: [SHORT_URL_TYPE], read: [] },
              },
            ],
          },
        ],
      },
      {
        name: i18n.translate(
          'xpack.digitalExperience.featureRegistry.remoteClustersSubFeatureName',
          { defaultMessage: 'Remote clusters' }
        ),
        description: i18n.translate(
          'xpack.digitalExperience.featureRegistry.remoteClustersSubFeatureDescription',
          {
            defaultMessage:
              "Allows users to choose which remote clusters' sessions and data this space's views include. They can see the name and connection state of every configured remote cluster, selected or not. Access to the data itself still depends on each user's own privileges on the remote cluster.",
          }
        ),
        privilegeGroups: [
          {
            groupType: 'independent',
            privileges: [
              {
                id: MANAGE_REMOTE_CLUSTERS_SUB_FEATURE_PRIVILEGE_ID,
                name: i18n.translate(
                  'xpack.digitalExperience.featureRegistry.manageRemoteClustersPrivilegeName',
                  { defaultMessage: 'Choose the remote clusters to search' }
                ),
                // Part of `all`, and taken off in a custom role: the choice is the space's, and
                // decides which clusters every user of the space queries.
                includeIn: 'all',
                api: [DIGITAL_EXPERIENCE_API_PRIVILEGES.manageRemoteClusters],
                ui: [DIGITAL_EXPERIENCE_UI_PRIVILEGES.manageRemoteClusters],
                savedObject: { all: [SETTINGS_SO_TYPE], read: [] },
              },
            ],
          },
        ],
      },
    ],
  });
};
