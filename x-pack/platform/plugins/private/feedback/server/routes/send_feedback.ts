/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { boundedString, schema, urlString } from '@kbn/config-schema';
import { KIBANA_PROJECTS, KIBANA_SOLUTIONS } from '@kbn/projects-solutions-groups';
import type { IRouter, AnalyticsServiceSetup } from '@kbn/core/server';
import { FEEDBACK_SUBMITTED_EVENT_TYPE } from '../src';

const MAX_FEEDBACK_CONTEXT_ENTRIES = 16;
const applicationIdPattern = /^[a-zA-Z0-9_:-]+$/;
const validSolutions = new Set<string>(['classic', ...KIBANA_PROJECTS, ...KIBANA_SOLUTIONS]);

const feedbackQuestionSchema = schema.object({
  id: schema.string({ minLength: 1, maxLength: 256 }),
  question: schema.string({ maxLength: 1024 }),
  answer: schema.string({ maxLength: 16384 }),
});

export const feedbackBodySchema = schema.object(
  {
    app_id: boundedString({
      minLength: 1,
      maxLength: 256,
      validate: (appId) => {
        if (!applicationIdPattern.test(appId)) {
          return 'must be a valid Kibana app or deep-link ID';
        }
      },
    }),
    user_email: schema.maybe(schema.string({ maxLength: 256 })),
    solution: boundedString({
      maxLength: 256,
      validate: (solution) => {
        if (!validSolutions.has(solution)) {
          return 'must be a known Kibana solution';
        }
      },
    }),
    csat_score: schema.maybe(
      schema.number({
        min: 1,
        max: 5,
        validate: (score) => {
          if (!Number.isInteger(score)) {
            return 'must be an integer';
          }
        },
      })
    ),
    questions: schema.maybe(schema.arrayOf(feedbackQuestionSchema, { maxSize: 2 })),
    organization_id: schema.maybe(schema.string({ maxLength: 256 })),
    allow_email_contact: schema.boolean(),
    url: urlString({
      validate: (path) => {
        if (
          !path.startsWith('/') ||
          path.startsWith('//') ||
          URL.parse(path, 'http://localhost')?.pathname !== path
        ) {
          return 'must be a Kibana pathname';
        }
      },
    }),
    context: schema.maybe(
      schema.recordOf(
        schema.string({ minLength: 1, maxLength: 64 }),
        schema.oneOf([schema.string({ maxLength: 256 }), schema.boolean(), schema.number()]),
        {
          validate: (value) => {
            if (Object.keys(value).length > MAX_FEEDBACK_CONTEXT_ENTRIES) {
              return `context cannot have more than ${MAX_FEEDBACK_CONTEXT_ENTRIES} entries`;
            }
          },
        }
      )
    ),
  },
  {
    validate: ({ csat_score: score, questions }) => {
      if (score === undefined && !questions?.some(({ answer }) => answer.trim().length > 0)) {
        return 'Feedback must include a score or an answer';
      }
    },
  }
);

export function registerSendFeedbackRoute(router: IRouter, analytics: AnalyticsServiceSetup) {
  router.post(
    {
      path: '/internal/feedback/send',
      validate: {
        body: feedbackBodySchema,
      },
      options: { access: 'internal' },
      security: {
        authz: {
          enabled: false,
          reason: 'This route allows users to send feedback data.',
        },
      },
    },
    async (context, request, response) => {
      const core = await context.core;

      const userId = await core.userProfile.getCurrentProfileId();
      try {
        analytics.reportEvent(FEEDBACK_SUBMITTED_EVENT_TYPE, {
          ...request.body,
          user_id: userId ?? undefined,
          source: 'kibana',
        });

        return response.ok({
          body: { success: true },
        });
      } catch (error) {
        return response.customError({
          body: error,
          statusCode: 500,
        });
      }
    }
  );
}
