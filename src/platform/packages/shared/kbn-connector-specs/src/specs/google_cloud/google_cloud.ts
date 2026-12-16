/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { lazySchema, z } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { googleRequest, projectIdSchema, readProject } from '../../lib/google_request';

/**
 * Auth: `gcp_service_account` is the primary (and recommended) type, matching the
 * non-interactive, app-only pattern already used by `.gcp_iam` and
 * `.google_cloud_monitoring` — a GCP service account JSON key is exchanged for a
 * short-lived OAuth access token via the JWT-bearer assertion flow (RFC 7523) on
 * every call. It needs no human consent step and is the Google-side analog of
 * Microsoft Graph's `oauth_client_credentials_private_key_jwt`.
 *
 * `bearer` is kept as a legacy/manual fallback (a human-pasted access token that
 * expires in about an hour), the same pattern `.google_workspace_admin` uses for
 * its own bearer fallback.
 */
export const GoogleCloud: ConnectorSpec = {
  metadata: {
    id: '.google_cloud',
    displayName: 'Google Cloud',
    description: i18n.translate('connectorSpecs.googleCloud.description', {
      defaultMessage:
        'Call project-scoped Google Cloud APIs for Compute, Storage, IAM, Logging, Resource Manager and Secret Manager metadata from workflows.',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['workflows'],
  },
  schema: lazySchema(() =>
    z.object({
      projectId: projectIdSchema.meta({
        widget: 'text',
        label: i18n.translate('connectorSpecs.googleCloud.projectId.label', {
          defaultMessage: 'Google Cloud project ID',
        }),
        placeholder: 'my-gcp-project',
      }),
    })
  ),
  auth: {
    types: [
      { type: 'gcp_service_account', isRecommended: true, defaults: {} },
      {
        type: 'bearer',
        isLegacy: true,
        defaults: {},
        overrides: {
          meta: {
            token: {
              helpText: i18n.translate('connectorSpecs.googleCloud.auth.bearer.token.helpText', {
                defaultMessage:
                  'An OAuth 2.0 access token scoped to the Google Cloud APIs this connector calls. Google access tokens expire after about one hour; use the Google Cloud service account auth type for a lasting connection.',
              }),
            },
          },
        },
      },
    ],
    headers: { Accept: 'application/json' },
  },
  actions: { request: googleRequest() },
  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.googleCloud.test.description', {
      defaultMessage: 'Verify Resource Manager read access to the configured project.',
    }),
    handler: async ({ client, config }) => {
      const projectId = projectIdSchema.parse(config?.projectId);
      await readProject(client, projectId);
      return { message: `Successfully read Google Cloud project ${projectId}.` };
    },
  },
};
