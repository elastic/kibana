/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { applicationServiceMock } from '@kbn/core-application-browser-internal/mocks';
import { CoreStart } from '@kbn/core-di-browser';
import { ALERTING_V2_FEATURES, ALERTING_V2_UI_CAPABILITIES } from '../../common/feature_privileges';
import { UserCapabilities } from '../services/user_capabilities';
import { createDiTestWrapper } from '../test_utils/di_test_wrapper';
import {
  ALERTS_PRIVILEGE_LABEL,
  CONNECTORS_PRIVILEGE_LABEL,
  useCanCreateExternalSource,
} from './use_can_create_external_source';

interface Privileges {
  canWriteAlerts: boolean;
  canCreateConnectors: boolean;
}

const renderUseCanCreateExternalSource = ({ canWriteAlerts, canCreateConnectors }: Privileges) => {
  const application = {
    ...applicationServiceMock.createStartContract(),
    capabilities: {
      navLinks: {},
      management: {},
      catalogue: {},
      [ALERTING_V2_FEATURES.alerts.id]: {
        [ALERTING_V2_UI_CAPABILITIES.alerts.all]: canWriteAlerts,
      },
      actions: { save: canCreateConnectors },
    },
  };
  const { Wrapper } = createDiTestWrapper((container) => {
    container.bind(CoreStart('application')).toConstantValue(application);
    container.bind(UserCapabilities).toConstantValue(new UserCapabilities(application));
  });

  return renderHook(() => useCanCreateExternalSource(), { wrapper: Wrapper });
};

describe('useCanCreateExternalSource', () => {
  it.each<Privileges>([
    { canWriteAlerts: true, canCreateConnectors: true },
    { canWriteAlerts: true, canCreateConnectors: false },
    { canWriteAlerts: false, canCreateConnectors: true },
    { canWriteAlerts: false, canCreateConnectors: false },
  ])('reports %j from the user capabilities', (privileges) => {
    const { result } = renderUseCanCreateExternalSource(privileges);

    expect(result.current).toEqual(privileges);
  });

  it('labels the privileges the way the roles UI does', () => {
    expect(ALERTS_PRIVILEGE_LABEL).toBe('Alerts: All');
    expect(CONNECTORS_PRIVILEGE_LABEL).toBe('Actions and Connectors: All');
  });
});
