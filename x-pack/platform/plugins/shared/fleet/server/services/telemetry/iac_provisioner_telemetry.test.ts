/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { analyticsServiceMock } from '@kbn/core/server/mocks';

import {
  IAC_PROVISIONER_CALLBACK_IDENTITY_CREATED_EVENT,
  IAC_PROVISIONER_CALLBACK_LAUNCHED_EVENT,
  IAC_PROVISIONER_CALLBACK_MANUAL_CREATE_EVENT,
  IAC_PROVISIONER_CALLBACK_RECEIVED_EVENT,
  IAC_PROVISIONER_CALLBACK_REPORT_JUDGED_EVENT,
  IAC_PROVISIONER_CALLBACK_UNAVAILABLE_EVENT,
  IAC_PROVISIONER_CALLBACK_WAIT_ENDED_EVENT,
} from '../../../common/telemetry/iac_provisioner_events';

import {
  reportIacProvisionerCallbackIdentityCreated,
  reportIacProvisionerCallbackLaunched,
  reportIacProvisionerCallbackReceived,
  reportIacProvisionerCallbackReportJudged,
  reportIacProvisionerCallbackUnavailable,
  setupIacProvisionerTelemetry,
} from './iac_provisioner_telemetry';

describe('IaC provisioner telemetry', () => {
  it('registers the callback received event and reports it with its fields', () => {
    const analytics = analyticsServiceMock.createAnalyticsServiceSetup();
    setupIacProvisionerTelemetry(analytics);

    expect(analytics.registerEventType).toHaveBeenCalledWith(
      IAC_PROVISIONER_CALLBACK_RECEIVED_EVENT
    );
    expect(IAC_PROVISIONER_CALLBACK_RECEIVED_EVENT.eventType).toBe(
      'iac_provisioner_callback_received'
    );

    reportIacProvisionerCallbackReceived({ provider: 'aws', originProof: 'missing' });

    expect(analytics.reportEvent).toHaveBeenCalledWith('iac_provisioner_callback_received', {
      provider: 'aws',
      originProof: 'missing',
    });
  });

  it('registers every callback event under the iac_provisioner_callback_ prefix', () => {
    const analytics = analyticsServiceMock.createAnalyticsServiceSetup();
    setupIacProvisionerTelemetry(analytics);

    const events = [
      IAC_PROVISIONER_CALLBACK_LAUNCHED_EVENT,
      IAC_PROVISIONER_CALLBACK_UNAVAILABLE_EVENT,
      IAC_PROVISIONER_CALLBACK_REPORT_JUDGED_EVENT,
      IAC_PROVISIONER_CALLBACK_IDENTITY_CREATED_EVENT,
      IAC_PROVISIONER_CALLBACK_WAIT_ENDED_EVENT,
      IAC_PROVISIONER_CALLBACK_MANUAL_CREATE_EVENT,
    ];
    expect(events.map((event) => event.eventType)).toEqual([
      'iac_provisioner_callback_launched',
      'iac_provisioner_callback_unavailable',
      'iac_provisioner_callback_report_judged',
      'iac_provisioner_callback_identity_created',
      'iac_provisioner_callback_wait_ended',
      'iac_provisioner_callback_manual_create',
    ]);
    for (const event of events) {
      expect(analytics.registerEventType).toHaveBeenCalledWith(event);
    }
  });

  it('reports the server-side callback events with their fields', () => {
    const analytics = analyticsServiceMock.createAnalyticsServiceSetup();
    setupIacProvisionerTelemetry(analytics);

    reportIacProvisionerCallbackLaunched({
      callbackId: 'cb-1',
      provider: 'aws',
      surface: 'onboarding',
      hasRenderedTemplate: true,
      blueprintId: 'workload_identity_federation',
      blueprintVersion: '1.5.0',
      accountType: 'single-account',
    });
    expect(analytics.reportEvent).toHaveBeenCalledWith('iac_provisioner_callback_launched', {
      callbackId: 'cb-1',
      provider: 'aws',
      surface: 'onboarding',
      hasRenderedTemplate: true,
      blueprintId: 'workload_identity_federation',
      blueprintVersion: '1.5.0',
      accountType: 'single-account',
    });

    reportIacProvisionerCallbackUnavailable({ reason: 'not_https' });
    expect(analytics.reportEvent).toHaveBeenCalledWith('iac_provisioner_callback_unavailable', {
      reason: 'not_https',
    });

    reportIacProvisionerCallbackReportJudged({
      provider: 'aws',
      outcome: 'unverified',
      rejectionReason: 'sts_unreachable',
      originProof: 'rejected',
      secondsSinceLaunch: 95,
      verifyLatencyMs: 10_000,
    });
    expect(analytics.reportEvent).toHaveBeenCalledWith('iac_provisioner_callback_report_judged', {
      provider: 'aws',
      outcome: 'unverified',
      rejectionReason: 'sts_unreachable',
      originProof: 'rejected',
      secondsSinceLaunch: 95,
      verifyLatencyMs: 10_000,
    });

    reportIacProvisionerCallbackIdentityCreated({
      callbackId: 'cb-1',
      provider: 'aws',
      source: 'poll_recovery',
      success: false,
      errorClass: 'other',
      applyLatencyMs: 42,
    });
    expect(analytics.reportEvent).toHaveBeenCalledWith(
      'iac_provisioner_callback_identity_created',
      {
        callbackId: 'cb-1',
        provider: 'aws',
        source: 'poll_recovery',
        success: false,
        errorClass: 'other',
        applyLatencyMs: 42,
      }
    );
  });
});
