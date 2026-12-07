/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';

import { entity_analytics_types_EntityType as EntityType } from '@kbn/security-solution-entity-analytics-common';
import { useFlyoutApi } from '../../../../use_flyout_api';
import { MisconfigurationInsights } from '.';
import { MISCONFIGURATION_INSIGHTS_TOOL_TEST_ID } from './test_ids';
import { FLYOUT_ORIGIN } from '../../../../../common/lib/telemetry';

const openMisconfigurationFindingAsChild = jest.fn();

jest.mock('../../../../shared/components/tools_flyout_header', () => ({
  ToolsFlyoutHeader: ({
    title,
    label,
    iconType,
    onTitleClick,
  }: {
    title: string;
    label?: string;
    iconType?: string;
    onTitleClick?: () => void;
  }) => (
    <button
      type="button"
      data-test-subj="mockToolsFlyoutHeader"
      data-title={title}
      data-label={label}
      data-icon-type={iconType}
      onClick={onTitleClick}
    />
  ),
}));

jest.mock(
  '../../../../../cloud_security_posture/components/csp_details/misconfiguration_findings_details_table',
  () => ({
    MisconfigurationFindingsDetailsTable: ({
      field,
      value,
      entityId,
      entityType,
      mode,
      onShowFinding,
    }: {
      field: string;
      value: string;
      entityId?: string;
      entityType?: string;
      mode?: string;
      onShowFinding?: (resourceId: string, ruleId: string, ruleName?: string) => void;
    }) => (
      <button
        type="button"
        data-test-subj="mockMisconfigurationFindingsDetailsTable"
        data-field={field}
        data-value={value}
        data-entity-id={entityId ?? ''}
        data-entity-type={entityType ?? ''}
        data-mode={mode ?? ''}
        onClick={() => onShowFinding?.('resource-1', 'rule-1', 'My Rule')}
      >
        {'misconfiguration-table'}
      </button>
    ),
  })
);

jest.mock('../../../../use_flyout_api');

describe('<MisconfigurationInsights /> host', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useFlyoutApi).mockReturnValue({
      openMisconfigurationFindingAsChild,
    } as unknown as ReturnType<typeof useFlyoutApi>);
  });

  it('renders the header with the title, host label and storage icon', () => {
    const { getByTestId } = render(
      <MisconfigurationInsights entityType={EntityType.host} value="my-host" />
    );
    const header = getByTestId('mockToolsFlyoutHeader');
    expect(header).toHaveAttribute('data-title', 'Misconfigurations');
    expect(header).toHaveAttribute('data-label', 'my-host');
    expect(header).toHaveAttribute('data-icon-type', 'storage');
  });

  it('renders the table inside a scrollable flyout body', () => {
    const { getByTestId } = render(
      <MisconfigurationInsights entityType={EntityType.host} value="my-host" />
    );
    const body = getByTestId(MISCONFIGURATION_INSIGHTS_TOOL_TEST_ID);
    expect(body).toBeInTheDocument();
    expect(body).toContainElement(getByTestId('mockMisconfigurationFindingsDetailsTable'));
  });

  it('forwards the host name and entity id to the findings table', () => {
    const { getByTestId } = render(
      <MisconfigurationInsights entityType={EntityType.host} value="my-host" entityId="euid-123" />
    );
    const table = getByTestId('mockMisconfigurationFindingsDetailsTable');
    expect(table).toHaveAttribute('data-field', 'host.name');
    expect(table).toHaveAttribute('data-value', 'my-host');
    expect(table).toHaveAttribute('data-entity-id', 'euid-123');
    expect(table).toHaveAttribute('data-entity-type', 'host');
    expect(table).toHaveAttribute('data-mode', '');
  });

  it('forwards the resolved mode to the findings table', () => {
    const { getByTestId } = render(
      <MisconfigurationInsights
        entityType={EntityType.host}
        value="my-host"
        entityId="euid-123"
        mode="resolved"
      />
    );
    expect(getByTestId('mockMisconfigurationFindingsDetailsTable')).toHaveAttribute(
      'data-mode',
      'resolved'
    );
  });

  it('forwards onShowEntity to the header click handler', () => {
    const onShowEntity = jest.fn();
    const { getByTestId } = render(
      <MisconfigurationInsights
        entityType={EntityType.host}
        value="my-host"
        onShowEntity={onShowEntity}
      />
    );
    getByTestId('mockToolsFlyoutHeader').click();
    expect(onShowEntity).toHaveBeenCalledTimes(1);
  });

  it('opens the misconfiguration finding as a child flyout when a row is expanded', () => {
    const { getByTestId } = render(
      <MisconfigurationInsights entityType={EntityType.host} value="my-host" />
    );
    getByTestId('mockMisconfigurationFindingsDetailsTable').click();
    expect(openMisconfigurationFindingAsChild).toHaveBeenCalledTimes(1);
    expect(openMisconfigurationFindingAsChild).toHaveBeenCalledWith(
      { resourceId: 'resource-1', ruleId: 'rule-1' },
      { title: 'Misconfiguration: My Rule', origin: FLYOUT_ORIGIN.MISCONFIGURATION_FINDING }
    );
  });
});

describe('<MisconfigurationInsights /> user', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useFlyoutApi).mockReturnValue({
      openMisconfigurationFindingAsChild,
    } as unknown as ReturnType<typeof useFlyoutApi>);
  });

  it('renders the header with the user label and user icon', () => {
    const { getByTestId } = render(
      <MisconfigurationInsights entityType={EntityType.user} value="my-user" />
    );
    const header = getByTestId('mockToolsFlyoutHeader');
    expect(header).toHaveAttribute('data-label', 'my-user');
    expect(header).toHaveAttribute('data-icon-type', 'user');
  });

  it('forwards the user name and entity type to the findings table', () => {
    const { getByTestId } = render(
      <MisconfigurationInsights entityType={EntityType.user} value="my-user" entityId="euid-456" />
    );
    const table = getByTestId('mockMisconfigurationFindingsDetailsTable');
    expect(table).toHaveAttribute('data-field', 'user.name');
    expect(table).toHaveAttribute('data-value', 'my-user');
    expect(table).toHaveAttribute('data-entity-id', 'euid-456');
    expect(table).toHaveAttribute('data-entity-type', 'user');
  });
});
