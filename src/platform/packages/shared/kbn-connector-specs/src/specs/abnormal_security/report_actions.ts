/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { apiUrl, getJson } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  GetAbuseCampaignInput,
  ListAbuseCampaignsInput,
  ListVendorCasesInput,
  SubmitFalseNegativeReportInput,
  VendorCaseIdInput,
} from './types';
import {
  GetAbuseCampaignInputSchema,
  ListAbuseCampaignsInputSchema,
  ListVendorCasesInputSchema,
  SubmitFalseNegativeReportInputSchema,
  VendorCaseIdInputSchema,
} from './types';

/** AI Security Mailbox campaigns, Detection 360 reports and vendor cases. */
export const reportActions: ConnectorSpec['actions'] = {
  listAbuseCampaigns: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listAbuseCampaigns,
    input: ListAbuseCampaignsInputSchema,
    handler: async (ctx, input: ListAbuseCampaignsInput) => getJson(ctx, ['abusecampaigns'], input),
  },

  getAbuseCampaign: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getAbuseCampaign,
    input: GetAbuseCampaignInputSchema,
    handler: async (ctx, input: GetAbuseCampaignInput) =>
      getJson(ctx, ['abusecampaigns', input.campaignId]),
  },

  submitFalseNegativeReport: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.submitFalseNegativeReport,
    input: SubmitFalseNegativeReportInputSchema,
    handler: async (ctx, input: SubmitFalseNegativeReportInput) => {
      await ctx.client.post(apiUrl(ctx, 'detection360', 'reports'), {
        report_type: 'false-negative',
        recipient_email: input.recipientEmail,
        sender_email: input.senderEmail,
        subject: input.subject,
        ...(input.receivedDate !== undefined ? { received_date: input.receivedDate } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
      });
      // Abnormal answers 202 with no report ID.
      return { accepted: true };
    },
  },

  listVendorCases: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listVendorCases,
    input: ListVendorCasesInputSchema,
    handler: async (ctx, input: ListVendorCasesInput) => getJson(ctx, ['vendor-cases'], input),
  },

  getVendorCase: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getVendorCase,
    input: VendorCaseIdInputSchema,
    handler: async (ctx, input: VendorCaseIdInput) => getJson(ctx, ['vendor-cases', input.caseId]),
  },
};
