/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrafficScenario } from './types';

/**
 * An insurance claims pipeline:
 *
 *   claim-intake ──http──▶ policy-lookup ─────────────▶ (postgres, redis)
 *        │                       ▲
 *        │                      grpc
 *        └──http──▶ fraud-check ─┘ ──kafka──▶ payment-processor ──kafka──▶ notification-dispatch
 *
 * Much of the work happens after the user got an answer, on the far side of two queues.
 */
export const CLAIMS_SCENARIO: TrafficScenario = {
  id: 'claims',
  description:
    'An insurance claims pipeline: intake, policy lookup, fraud check, payment, notification.',
  entryService: 'claim-intake',
  faultyService: 'fraud-check',
  entryOperations: [
    { method: 'GET', route: '/claims/{id}', calls: 'policy-lookup' },
    { method: 'POST', route: '/claims', calls: 'fraud-check' },
  ],
  businessEvent: {
    entity: 'claim',
    route: '/claims',
    successStatuses: ['approved', 'approved', 'under_review'],
    failureStatus: 'rejected',
    index: 'logs-claims-default',
  },
  serviceGraph: {
    services: [
      {
        name: 'claim-intake',
        runtime: 'node',
        version: '2.8.1',
        namespace: 'claims',
        infraDeps: ['postgres', 'kafka'],
        messages: {
          success: ['Claim received', 'Claim status returned', 'Claim documents attached'],
          error: [
            'Claim could not be filed: fraud screening did not complete',
            'Claim submission failed: upstream service returned an error',
          ],
        },
      },
      {
        name: 'policy-lookup',
        runtime: 'java',
        version: '5.1.0',
        namespace: 'claims',
        infraDeps: ['postgres', 'redis'],
        messages: {
          success: ['Policy found', 'Coverage verified', 'Policy served from cache'],
          error: [
            'Policy lookup failed: no active policy for the given holder',
            'Coverage check failed: policy store query timed out',
          ],
        },
      },
      {
        name: 'fraud-check',
        runtime: 'python',
        version: '0.14.2',
        namespace: 'claims',
        infraDeps: ['elasticsearch', 'mongodb'],
        messages: {
          success: ['Fraud screening passed', 'Risk score computed', 'Claim cleared for payment'],
          error: [
            'Fraud screening failed: scoring model did not answer within 10s',
            'Risk score unavailable: claimant history could not be loaded',
            'Claim held: risk score above the automatic approval threshold',
          ],
        },
      },
      {
        name: 'payment-processor',
        runtime: 'go',
        version: '3.3.7',
        namespace: 'payments',
        infraDeps: ['postgres', 'kafka'],
        messages: {
          success: ['Payout scheduled', 'Payout instruction sent to bank', 'Ledger entry written'],
          error: [
            'Payout failed: bank rejected the transfer instruction',
            'Ledger write failed: transaction rolled back after a lock timeout',
          ],
        },
      },
      {
        name: 'notification-dispatch',
        runtime: 'node',
        version: '1.6.0',
        namespace: 'notifications',
        infraDeps: ['redis', 'kafka'],
        messages: {
          success: ['Claimant notified by email', 'Status update pushed', 'SMS queued'],
          error: [
            'Notification not delivered: mail provider returned 429',
            'Notification skipped: no contact preference on file',
          ],
        },
      },
    ],
    edges: [
      { source: 'claim-intake', target: 'policy-lookup', protocol: 'http' },
      { source: 'claim-intake', target: 'fraud-check', protocol: 'http' },
      { source: 'fraud-check', target: 'policy-lookup', protocol: 'grpc' },
      { source: 'fraud-check', target: 'payment-processor', protocol: 'kafka' },
      { source: 'payment-processor', target: 'notification-dispatch', protocol: 'kafka' },
    ],
  },
};
