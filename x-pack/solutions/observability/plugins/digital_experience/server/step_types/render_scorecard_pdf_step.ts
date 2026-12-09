/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment-timezone';
import { ExecutionError } from '@kbn/workflows/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { z } from '@kbn/zod/v4';
import {
  InputSchema,
  renderScorecardPdfStepCommonDefinition,
} from '../../common/step_types/render_scorecard_pdf_step';
import { toPdfAttachment, toPdfFileName } from '../lib/report/pdf/pdf_file';
import { renderScorecardPdf } from '../lib/report/scorecard_pdf';

export const renderScorecardPdfStepDefinition = () =>
  createServerStepDefinition({
    ...renderScorecardPdfStepCommonDefinition,
    handler: async ({ input: renderedInput, logger }) => {
      // The runner passes templated values on without validating them again.
      const parsed = InputSchema.safeParse(renderedInput);
      if (!parsed.success) {
        return {
          error: new ExecutionError({
            type: 'ValidationError',
            message: z.prettifyError(parsed.error),
          }),
        };
      }
      const { report, time_zone: timeZone } = parsed.data;
      if (moment.tz.zone(timeZone) === null) {
        return {
          error: new ExecutionError({
            type: 'ValidationError',
            message: `Unknown time zone: ${timeZone}`,
          }),
        };
      }
      try {
        const pdf = await renderScorecardPdf(report, { timeZone });
        return {
          output: toPdfAttachment({
            pdf,
            fileName: toPdfFileName({
              reportKind: 'scorecard',
              subject: report.serviceName,
              generatedAt: report.generatedAt,
            }),
          }),
        };
      } catch (error) {
        logger.error('Could not render the Digital Experience scorecard PDF', error);
        return {
          error: new Error(
            error instanceof Error
              ? error.message
              : 'Could not render the Digital Experience scorecard PDF'
          ),
        };
      }
    },
  });
