/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionError } from '@kbn/workflows/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { z } from '@kbn/zod/v4';
import {
  InputSchema,
  renderScorecardPdfStepCommonDefinition,
  SCORECARD_PDF_CONTENT_TYPE,
} from '../../common/step_types/render_scorecard_pdf_step';
import { renderScorecardPdf } from '../lib/report/scorecard_pdf';

const toFileName = (serviceName: string, generatedAt: number): string => {
  const safeName = serviceName.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 64);
  const day = new Date(generatedAt).toISOString().slice(0, 10);
  return `digital-experience-scorecard-${safeName}-${day}.pdf`;
};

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
      const { report } = parsed.data;
      try {
        const pdf = await renderScorecardPdf(report);
        return {
          output: {
            filename: toFileName(report.serviceName, report.generatedAt),
            content: Buffer.from(pdf).toString('base64'),
            contentType: SCORECARD_PDF_CONTENT_TYPE,
            encoding: 'base64' as const,
          },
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
