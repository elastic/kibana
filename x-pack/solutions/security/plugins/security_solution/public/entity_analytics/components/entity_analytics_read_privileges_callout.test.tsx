/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { TestProviders } from '../../common/mock';
import { EntityAnalyticsReadPrivilegesCallout } from './entity_analytics_read_privileges_callout';
import type { RiskEngineMissingPrivilegesResponse } from '../hooks/use_missing_risk_engine_privileges';
import type { EntityAnalyticsPrivileges } from '../../../common/api/entity_analytics';
import { LEADS_INDEX_PATTERN } from '../../../common/entity_analytics/lead_generation/constants';

jest.mock('../../common/components/callouts/use_callout_storage', () => ({
  useCallOutStorage: () => ({
    isVisible: () => true,
    dismiss: jest.fn(),
  }),
}));

const ALL_PRIVILEGES_GRANTED: RiskEngineMissingPrivilegesResponse = {
  isLoading: false,
  hasAllRequiredPrivileges: true,
};

const RISK_ENGINE_PRIVILEGE = 'risk-score-index-pattern';
const ENTITY_ENGINE_PRIVILEGE = 'entities-store-index-pattern';
const CALLOUT_TITLE = 'Insufficient privileges';

const makeEntityEnginePrivileges = (
  indexPrivileges: Record<string, Record<string, boolean>>,
  kibanaPrivileges?: Record<string, boolean>
): EntityAnalyticsPrivileges => ({
  has_all_required: true,
  has_read_permissions: true,
  privileges: {
    elasticsearch: { index: indexPrivileges },
    kibana: kibanaPrivileges,
  },
});

const ML_KIBANA_READ_ACTION = 'ui:ml/canGetJobs';

const renderCallout = (
  riskEngineReadPrivileges: RiskEngineMissingPrivilegesResponse,
  entityEnginePrivileges: EntityAnalyticsPrivileges | undefined,
  leadGenerationPrivileges?: EntityAnalyticsPrivileges,
  anomalyPrivileges?: EntityAnalyticsPrivileges,
  alertsIndexPrivileges?: Record<string, Record<string, boolean>>,
  alertsFeatureMissing?: boolean
) =>
  render(
    <TestProviders>
      <EntityAnalyticsReadPrivilegesCallout
        riskEngineReadPrivileges={riskEngineReadPrivileges}
        entityEnginePrivileges={entityEnginePrivileges}
        leadGenerationPrivileges={leadGenerationPrivileges}
        anomalyPrivileges={anomalyPrivileges}
        alertsIndexPrivileges={alertsIndexPrivileges}
        alertsFeatureMissing={alertsFeatureMissing}
        id="entity-analytics-home"
      />
    </TestProviders>
  );

describe('EntityAnalyticsReadPrivilegesCallout', () => {
  it('renders nothing when all privileges are granted', () => {
    renderCallout(ALL_PRIVILEGES_GRANTED, makeEntityEnginePrivileges({}));

    expect(screen.queryByText(CALLOUT_TITLE)).not.toBeInTheDocument();
  });

  it('renders nothing while risk engine privileges are loading', () => {
    renderCallout({ isLoading: true }, makeEntityEnginePrivileges({}));

    expect(screen.queryByText(CALLOUT_TITLE)).not.toBeInTheDocument();
  });

  it('renders nothing when entityEnginePrivileges is undefined', () => {
    renderCallout(ALL_PRIVILEGES_GRANTED, undefined);

    expect(screen.queryByText(CALLOUT_TITLE)).not.toBeInTheDocument();
  });

  it('shows callout when risk engine has missing read index privileges', () => {
    const missingPrivileges: RiskEngineMissingPrivilegesResponse = {
      isLoading: false,
      hasAllRequiredPrivileges: false,
      missingPrivileges: {
        indexPrivileges: [[RISK_ENGINE_PRIVILEGE, ['read']]],
        clusterPrivileges: { enable: [], run: [] },
      },
    };

    renderCallout(missingPrivileges, makeEntityEnginePrivileges({}));

    expect(screen.getByText(CALLOUT_TITLE)).toBeInTheDocument();
    expect(screen.getByText(RISK_ENGINE_PRIVILEGE)).toBeInTheDocument();
  });

  it('shows callout when the alerts index is missing read privilege', () => {
    const alertsIndex = '.alerts-security.alerts-default';

    renderCallout(ALL_PRIVILEGES_GRANTED, makeEntityEnginePrivileges({}), undefined, undefined, {
      [alertsIndex]: { read: false, view_index_metadata: true, write: false },
    });

    expect(screen.getByText(CALLOUT_TITLE)).toBeInTheDocument();
    expect(screen.getByText(alertsIndex)).toBeInTheDocument();
  });

  it('renders nothing when the alerts index has read but lacks the privileges the page does not use', () => {
    renderCallout(ALL_PRIVILEGES_GRANTED, makeEntityEnginePrivileges({}), undefined, undefined, {
      '.alerts-security.alerts-default': {
        read: true,
        view_index_metadata: false,
        write: false,
        maintenance: false,
      },
    });

    expect(screen.queryByText(CALLOUT_TITLE)).not.toBeInTheDocument();
  });

  it('shows callout when entity store index is missing read privilege', () => {
    const entityPrivileges = makeEntityEnginePrivileges({
      [ENTITY_ENGINE_PRIVILEGE]: { read: false, view_index_metadata: false },
    });

    renderCallout(ALL_PRIVILEGES_GRANTED, entityPrivileges);

    expect(screen.getByText(CALLOUT_TITLE)).toBeInTheDocument();
    expect(screen.getByText(ENTITY_ENGINE_PRIVILEGE)).toBeInTheDocument();
  });

  it('combines missing privileges from both risk engine and entity store', () => {
    const missingRiskPrivileges: RiskEngineMissingPrivilegesResponse = {
      isLoading: false,
      hasAllRequiredPrivileges: false,
      missingPrivileges: {
        indexPrivileges: [[RISK_ENGINE_PRIVILEGE, ['read']]],
        clusterPrivileges: { enable: [], run: [] },
      },
    };
    const entityPrivileges = makeEntityEnginePrivileges({
      [ENTITY_ENGINE_PRIVILEGE]: { read: false, view_index_metadata: false },
    });

    renderCallout(missingRiskPrivileges, entityPrivileges);

    expect(screen.getByText(CALLOUT_TITLE)).toBeInTheDocument();
    expect(screen.getByText(RISK_ENGINE_PRIVILEGE)).toBeInTheDocument();
    expect(screen.getByText(ENTITY_ENGINE_PRIVILEGE)).toBeInTheDocument();
  });

  it('shows callout when entity store index is missing view_index_metadata even if read is true', () => {
    const entityPrivileges = makeEntityEnginePrivileges({
      [ENTITY_ENGINE_PRIVILEGE]: { read: true, view_index_metadata: false },
    });

    renderCallout(ALL_PRIVILEGES_GRANTED, entityPrivileges);

    expect(screen.getByText(CALLOUT_TITLE)).toBeInTheDocument();
    expect(screen.getByText(ENTITY_ENGINE_PRIVILEGE)).toBeInTheDocument();
  });

  it('renders nothing when risk engine has missing privileges but empty index list', () => {
    const missingPrivileges: RiskEngineMissingPrivilegesResponse = {
      isLoading: false,
      hasAllRequiredPrivileges: false,
      missingPrivileges: {
        indexPrivileges: [],
        clusterPrivileges: { enable: ['cluster-privilege'], run: [] },
      },
    };

    renderCallout(missingPrivileges, makeEntityEnginePrivileges({}));

    expect(screen.queryByText(CALLOUT_TITLE)).not.toBeInTheDocument();
  });

  it('shows callout when lead generation index is missing read privilege', () => {
    const leadsIndex = LEADS_INDEX_PATTERN;
    const leadPrivileges = makeEntityEnginePrivileges({
      [leadsIndex]: { read: false, view_index_metadata: true },
    });

    renderCallout(ALL_PRIVILEGES_GRANTED, makeEntityEnginePrivileges({}), leadPrivileges);

    expect(screen.getByText(CALLOUT_TITLE)).toBeInTheDocument();
    expect(screen.getByText(leadsIndex)).toBeInTheDocument();
  });

  it('combines missing privileges from risk engine, entity store, and lead generation', () => {
    const leadsIndex = LEADS_INDEX_PATTERN;
    const missingRiskPrivileges: RiskEngineMissingPrivilegesResponse = {
      isLoading: false,
      hasAllRequiredPrivileges: false,
      missingPrivileges: {
        indexPrivileges: [[RISK_ENGINE_PRIVILEGE, ['read']]],
        clusterPrivileges: { enable: [], run: [] },
      },
    };
    const entityPrivileges = makeEntityEnginePrivileges({
      [ENTITY_ENGINE_PRIVILEGE]: { read: false, view_index_metadata: false },
    });
    const leadPrivileges = makeEntityEnginePrivileges({
      [leadsIndex]: { read: false, view_index_metadata: true },
    });

    renderCallout(missingRiskPrivileges, entityPrivileges, leadPrivileges);

    expect(screen.getByText(CALLOUT_TITLE)).toBeInTheDocument();
    expect(screen.getByText(RISK_ENGINE_PRIVILEGE)).toBeInTheDocument();
    expect(screen.getByText(ENTITY_ENGINE_PRIVILEGE)).toBeInTheDocument();
    expect(screen.getByText(leadsIndex)).toBeInTheDocument();
  });

  it('renders nothing when lead generation privileges are undefined', () => {
    renderCallout(ALL_PRIVILEGES_GRANTED, makeEntityEnginePrivileges({}), undefined);

    expect(screen.queryByText(CALLOUT_TITLE)).not.toBeInTheDocument();
  });

  it('renders nothing when anomaly privileges are undefined', () => {
    renderCallout(ALL_PRIVILEGES_GRANTED, makeEntityEnginePrivileges({}), undefined, undefined);

    expect(screen.queryByText(CALLOUT_TITLE)).not.toBeInTheDocument();
  });

  it('shows callout when anomaly ML kibana privilege is missing', () => {
    const anomalyPrivileges = makeEntityEnginePrivileges({}, { [ML_KIBANA_READ_ACTION]: false });

    renderCallout(
      ALL_PRIVILEGES_GRANTED,
      makeEntityEnginePrivileges({}),
      undefined,
      anomalyPrivileges
    );

    expect(screen.getByText(CALLOUT_TITLE)).toBeInTheDocument();
    expect(screen.getByText('Machine Learning')).toBeInTheDocument();
  });

  it('shows callout when the Alerts feature privilege is missing', () => {
    renderCallout(
      ALL_PRIVILEGES_GRANTED,
      makeEntityEnginePrivileges({}),
      undefined,
      undefined,
      undefined,
      true
    );

    expect(screen.getByText(CALLOUT_TITLE)).toBeInTheDocument();
    expect(screen.getByText('Alerts')).toBeInTheDocument();
  });

  it('renders nothing when the Alerts feature privilege is not reported missing', () => {
    renderCallout(
      ALL_PRIVILEGES_GRANTED,
      makeEntityEnginePrivileges({}),
      undefined,
      undefined,
      undefined,
      false
    );

    expect(screen.queryByText(CALLOUT_TITLE)).not.toBeInTheDocument();
  });

  it('renders nothing when anomaly ML kibana privilege is granted', () => {
    const anomalyPrivileges = makeEntityEnginePrivileges({}, { [ML_KIBANA_READ_ACTION]: true });

    renderCallout(
      ALL_PRIVILEGES_GRANTED,
      makeEntityEnginePrivileges({}),
      undefined,
      anomalyPrivileges
    );

    expect(screen.queryByText(CALLOUT_TITLE)).not.toBeInTheDocument();
  });

  it('shows callout when anomaly index is missing read privilege', () => {
    const anomalyIndex = '.ml-anomalies-*';
    const anomalyPrivileges = makeEntityEnginePrivileges({
      [anomalyIndex]: { read: false, view_index_metadata: true },
    });

    renderCallout(
      ALL_PRIVILEGES_GRANTED,
      makeEntityEnginePrivileges({}),
      undefined,
      anomalyPrivileges
    );

    expect(screen.getByText(CALLOUT_TITLE)).toBeInTheDocument();
    expect(screen.getByText(anomalyIndex)).toBeInTheDocument();
  });

  it('combines missing privileges from all sources including anomaly', () => {
    const leadsIndex = LEADS_INDEX_PATTERN;
    const anomalyIndex = '.ml-anomalies-*';
    const missingRiskPrivileges: RiskEngineMissingPrivilegesResponse = {
      isLoading: false,
      hasAllRequiredPrivileges: false,
      missingPrivileges: {
        indexPrivileges: [[RISK_ENGINE_PRIVILEGE, ['read']]],
        clusterPrivileges: { enable: [], run: [] },
      },
    };
    const entityPrivileges = makeEntityEnginePrivileges({
      [ENTITY_ENGINE_PRIVILEGE]: { read: false, view_index_metadata: false },
    });
    const leadPrivileges = makeEntityEnginePrivileges({
      [leadsIndex]: { read: false, view_index_metadata: true },
    });
    const anomalyPrivileges = makeEntityEnginePrivileges(
      { [anomalyIndex]: { read: false, view_index_metadata: true } },
      { [ML_KIBANA_READ_ACTION]: false }
    );

    renderCallout(missingRiskPrivileges, entityPrivileges, leadPrivileges, anomalyPrivileges);

    expect(screen.getByText(CALLOUT_TITLE)).toBeInTheDocument();
    expect(screen.getByText(RISK_ENGINE_PRIVILEGE)).toBeInTheDocument();
    expect(screen.getByText(ENTITY_ENGINE_PRIVILEGE)).toBeInTheDocument();
    expect(screen.getByText(leadsIndex)).toBeInTheDocument();
    expect(screen.getByText(anomalyIndex)).toBeInTheDocument();
    expect(screen.getByText('Machine Learning')).toBeInTheDocument();
  });

  it('keys the dismissal by missing index and feature privileges', () => {
    const missingPrivileges: RiskEngineMissingPrivilegesResponse = {
      isLoading: false,
      hasAllRequiredPrivileges: false,
      missingPrivileges: {
        indexPrivileges: [[RISK_ENGINE_PRIVILEGE, ['read']]],
        clusterPrivileges: { enable: [], run: [] },
      },
    };

    renderCallout(
      missingPrivileges,
      makeEntityEnginePrivileges({}),
      undefined,
      undefined,
      undefined,
      true
    );

    expect(
      screen.getByTestId(
        'callout-entity-analytics-home-missing-privileges-3ee5ef4f17b2899b11a9cb77a15f900b735f9ea706d0991fd7648889ca1e2f8c'
      )
    ).toBeInTheDocument();
  });
});
