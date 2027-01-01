/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * OpenCTI connector
 *
 * Reads and writes threat intel on a customer-hosted OpenCTI platform through its GraphQL API
 * (one POST endpoint, `<platform address>/graphql`): indicators, observables, labels and
 * marking definitions.
 *
 * Auth: `Authorization: Bearer <API token>`, with an optional private CA.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { openctiRequest } from './client';
import { graphActions } from './graph_actions';
import { indicatorActions } from './indicator_actions';
import { observableActions } from './observable_actions';
import { TEST_CONNECTION } from './queries';

export const Opencti: ConnectorSpec = {
  metadata: {
    id: '.opencti',
    displayName: 'OpenCTI',
    description: i18n.translate('connectorSpecs.opencti.metadata.description', {
      defaultMessage:
        'Search and create indicators and observables in OpenCTI, update their scores, and label them.',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [
      {
        type: 'bearer_with_tls',
        isRecommended: true,
        defaults: {},
        overrides: {
          label: i18n.translate('connectorSpecs.opencti.auth.bearerWithTls.label', {
            defaultMessage: 'API token',
          }),
          meta: {
            token: {
              label: i18n.translate('connectorSpecs.opencti.auth.token.label', {
                defaultMessage: 'API token',
              }),
              helpText: i18n.translate('connectorSpecs.opencti.auth.token.helpText', {
                defaultMessage:
                  'The API token of a dedicated OpenCTI user, shown in its profile under API access. Paste the token only: the connector sends the Authorization header itself. The user needs the capabilities Allow token usage (APIACCESS_USETOKEN) and Access knowledge (KNOWLEDGE) for the read actions, Create / Update knowledge (KNOWLEDGE_KNUPDATE) for the create, update and label actions, and Delete knowledge (KNOWLEDGE_KNUPDATE_KNDELETE) for deleteObject. Its allowed markings limit what it reads and which markings it can apply, and its maximum confidence level decides whether it can change an existing object.',
              }),
            },
            caCert: {
              label: i18n.translate('connectorSpecs.opencti.auth.caCert.label', {
                defaultMessage: 'Server CA certificate (PEM)',
              }),
              helpText: i18n.translate('connectorSpecs.opencti.auth.caCert.helpText', {
                defaultMessage:
                  'PEM certificate of the authority that issued the certificate of your OpenCTI address, when a private authority issued it. Leave empty for a certificate from a public authority.',
              }),
            },
            verificationMode: {
              helpText: i18n.translate('connectorSpecs.opencti.auth.verificationMode.helpText', {
                defaultMessage:
                  'How strictly to check the OpenCTI certificate. "full" checks the certificate and the host name, "certificate" checks the certificate only, and "none" turns checking off and is only for testing.',
              }),
            },
          },
        },
      },
    ],
  },

  schema: lazySchema(() =>
    z
      .object({
        url: z
          .url({ protocol: /^https$/ })
          .max(2048)
          .refine(
            (value) => {
              if (!URL.canParse(value)) return false;
              const { username, password } = new URL(value);
              return !username && !password && !value.includes('?') && !value.includes('#');
            },
            {
              message:
                'The OpenCTI address cannot contain a user name, a password, a query (?) or a fragment (#)',
            }
          )
          .describe('OpenCTI platform address')
          .meta({
            widget: 'text',
            placeholder: 'https://opencti.example.com',
            validate: { allowedHosts: true },
            label: i18n.translate('connectorSpecs.opencti.config.url.label', {
              defaultMessage: 'OpenCTI URL',
            }),
            helpText: i18n.translate('connectorSpecs.opencti.config.url.helpText', {
              defaultMessage:
                'The https address you open OpenCTI at in a browser, for example https://opencti.example.com, with its base path if the platform is served under one. Use the address of your own platform, whoever hosts it. The connector adds /graphql. The host must be in the Kibana allowed hosts list.',
            }),
          }),
      })
      .strict()
  ),

  validateUrls: { fields: ['url'] },

  actions: {
    ...indicatorActions,
    ...observableActions,
    ...graphActions,
  },

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.opencti.test.description', {
      defaultMessage:
        'Reads the OpenCTI version and the user the token belongs to, which checks the address, the certificate and the token.',
    }),
    handler: async (ctx) => {
      const { about, me } = await openctiRequest<{
        about: { version: string };
        me: { id: string; name: string };
      }>(ctx, 'test', TEST_CONNECTION, {});
      return {
        message: `Connected to OpenCTI ${about.version} as ${me.name}`,
        version: about.version,
        user: me.name,
        userId: me.id,
      };
    },
  },

  skill: [
    '## OpenCTI connector',
    '',
    'Threat intel on one OpenCTI platform, read and written as the connector account.',
    '',
    '### Enrich an alert',
    '- `getObservables` with `value` (or `hash` for a file) tells whether an artifact is known and how it is scored.',
    '- `getIndicators` with `name` or `pattern` finds the detection for it; `search` is fuzzy and can return many loose matches.',
    '',
    '### Write intel back',
    '- Resolve ids first: `listLabels` for `labelIds`, `listMarkingDefinitions` for `markingIds`. Label text is not accepted.',
    '- `createObservable` for the artifact, `createIndicator` for the detection pattern, then `addLabel` for triage.',
    '- A create on an existing pattern or value updates that object: the name, description and score you send replace the stored ones, labels are added, and a marking of a kind already set (such as TLP) replaces the stored one only when it is more restrictive. So look the object up first and send the score you mean it to have.',
    '- An object stored at a higher confidence than the connector account keeps its values without an error and only gains labels: read the answer, not what you sent.',
    '- `updateObservable` changes an observable score in place.',
    '',
    '### What you cannot do',
    'You cannot revoke an indicator, change its confidence, delete objects or remove labels. Tell the user what should change, with the ids, so a person or a workflow can do it.',
  ].join('\n'),
};
