/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaFeatureConfig } from '@kbn/features-plugin/common';
import { featuresPluginMock } from '@kbn/features-plugin/server/mocks';
import { NIGHTSHIFT_API_PRIVILEGES, NIGHTSHIFT_SOURCE_SO_TYPE } from '@kbn/nightshift-shared';
import { registerNightshiftFeature } from './register_feature';

const getRegisteredFeature = (): KibanaFeatureConfig => {
  const features = featuresPluginMock.createSetup();
  registerNightshiftFeature(features);
  return features.registerKibanaFeature.mock.calls[0][0];
};

describe('registerNightshiftFeature', () => {
  it('grants the agentic investigations, proposals and Slack app API privileges with `all`', () => {
    const { privileges } = getRegisteredFeature();

    expect(privileges?.all.api).toEqual([
      NIGHTSHIFT_API_PRIVILEGES.read,
      NIGHTSHIFT_API_PRIVILEGES.manage,
      'read_investigations',
      'manage_investigations',
      'read_proposals',
      'manage_proposals',
      'read_slack_app',
      'manage_slack_app',
    ]);
  });

  it('grants only the investigations, proposals and Slack app read API privileges with `read`', () => {
    const { privileges } = getRegisteredFeature();

    expect(privileges?.read.api).toEqual([
      NIGHTSHIFT_API_PRIVILEGES.read,
      'read_investigations',
      'read_proposals',
      'read_slack_app',
    ]);
  });

  it('grants configuring the Slack app only with the Manage engines sub-feature', () => {
    const [{ privileges }] = getRegisteredFeature().subFeatures![0].privilegeGroups;

    expect(privileges[0].api).toEqual([NIGHTSHIFT_API_PRIVILEGES.configure, 'configure_slack_app']);
  });

  it('grants the Alerting v2 rule and relay app connection saved objects as all with `all` and as read with `read`', () => {
    const { privileges } = getRegisteredFeature();

    expect(privileges?.all.savedObject).toEqual({
      all: [NIGHTSHIFT_SOURCE_SO_TYPE, 'alerting_rule', 'relay-app-connection'],
      read: [],
    });
    expect(privileges?.read.savedObject).toEqual({
      all: [],
      read: [NIGHTSHIFT_SOURCE_SO_TYPE, 'alerting_rule', 'relay-app-connection'],
    });
  });

  it('grants alerts read with both `all` and `read`', () => {
    const { privileges } = getRegisteredFeature();

    expect(privileges?.all.alerts).toEqual({ read: true });
    expect(privileges?.read.alerts).toEqual({ read: true });
  });
});
