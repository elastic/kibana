/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, renderHook } from '@testing-library/react';
import { TableId } from '@kbn/securitysolution-data-table';
import { TestProviders } from '../../../common/mock';
import { DocumentDetailsProvider, useDocumentDetailsContext } from './document_details_context';
import type { DocumentDetailsContext } from './document_details_context';
import { useEventDetails } from '../hooks/use_event_details';
import { useBasicDataFromDetailsData } from '../hooks/use_basic_data_from_details_data';
import { useRuleWithFallback } from '../../../detection_engine/rule_management/logic/use_rule_with_fallback';
import { useAlertsPrivileges } from '../../../detections/containers/detection_engine/alerts/use_alerts_privileges';
import { FLYOUT_ERROR_TEST_ID, FLYOUT_LOADING_TEST_ID } from '../components/test_ids';

jest.mock('../hooks/use_event_details');
jest.mock('../hooks/use_basic_data_from_details_data');
jest.mock('../../../detection_engine/rule_management/logic/use_rule_with_fallback');
jest.mock('../../../detections/containers/detection_engine/alerts/use_alerts_privileges');

const CHILD_TEST_ID = 'child';
// FlyoutMissingAlertsPrivilege forwards its data-test-subj to NoPrivileges, which drops it.
const NO_PRIVILEGES_TEST_ID = 'noPrivilegesPage';
const ALERTS_INDEX = '.alerts-security.alerts-default';

const refetchFlyoutData = jest.fn();
const getFieldsData = jest.fn();
const eventDetails = {
  browserFields: {},
  dataAsNestedObject: { _id: 'event-id' },
  dataFormattedForFieldBrowser: [],
  getFieldsData,
  loading: false,
  refetchFlyoutData,
  searchHit: { _id: 'event-id', _index: ALERTS_INDEX },
};

let capturedContext: DocumentDetailsContext | undefined;
const Child = () => {
  capturedContext = useDocumentDetailsContext();
  return <div data-test-subj={CHILD_TEST_ID} />;
};

const renderProvider = (
  props: Partial<React.ComponentProps<typeof DocumentDetailsProvider>> = {}
) =>
  render(
    <TestProviders>
      <DocumentDetailsProvider
        id="event-id"
        indexName={ALERTS_INDEX}
        scopeId="alerts-page"
        {...props}
      >
        <Child />
      </DocumentDetailsProvider>
    </TestProviders>
  );

describe('DocumentDetailsProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    capturedContext = undefined;
    (useAlertsPrivileges as jest.Mock).mockReturnValue({ hasAlertsRead: true });
    (useEventDetails as jest.Mock).mockReturnValue(eventDetails);
    (useBasicDataFromDetailsData as jest.Mock).mockReturnValue({ ruleId: 'rule-id' });
    (useRuleWithFallback as jest.Mock).mockReturnValue({
      rule: { investigation_fields: { field_names: ['host.name'] } },
    });
  });

  it('renders the children with the built context value', () => {
    const { getByTestId } = renderProvider({ jumpToEntityId: 'entity', jumpToCursor: 'cursor' });

    expect(getByTestId(CHILD_TEST_ID)).toBeInTheDocument();
    expect(useEventDetails).toHaveBeenCalledWith({
      eventId: 'event-id',
      indexName: ALERTS_INDEX,
      skip: false,
    });
    expect(useRuleWithFallback).toHaveBeenCalledWith('rule-id');
    expect(capturedContext).toEqual({
      eventId: 'event-id',
      indexName: ALERTS_INDEX,
      scopeId: 'alerts-page',
      browserFields: eventDetails.browserFields,
      dataAsNestedObject: eventDetails.dataAsNestedObject,
      dataFormattedForFieldBrowser: eventDetails.dataFormattedForFieldBrowser,
      searchHit: eventDetails.searchHit,
      investigationFields: ['host.name'],
      refetchFlyoutData,
      getFieldsData,
      isRulePreview: false,
      isPreviewMode: false,
      jumpToEntityId: 'entity',
      jumpToCursor: 'cursor',
    });
  });

  it('defaults investigation fields to an empty array when the rule has none', () => {
    (useRuleWithFallback as jest.Mock).mockReturnValue({ rule: null });
    renderProvider();
    expect(capturedContext?.investigationFields).toEqual([]);
  });

  it('flags rule preview and preview mode', () => {
    renderProvider({ scopeId: TableId.rulePreview, isPreviewMode: true });
    expect(capturedContext?.isRulePreview).toBe(true);
    expect(capturedContext?.isPreviewMode).toBe(true);
  });

  it('renders the loading state while the event details are loading', () => {
    (useEventDetails as jest.Mock).mockReturnValue({ ...eventDetails, loading: true });
    const { getByTestId, queryByTestId } = renderProvider();
    expect(getByTestId(FLYOUT_LOADING_TEST_ID)).toBeInTheDocument();
    expect(queryByTestId(CHILD_TEST_ID)).not.toBeInTheDocument();
  });

  it('renders the missing privilege message and skips the fetch for an alert without alerts read privilege', () => {
    (useAlertsPrivileges as jest.Mock).mockReturnValue({ hasAlertsRead: false });
    const { getByTestId, queryByTestId } = renderProvider();

    expect(useEventDetails).toHaveBeenCalledWith(expect.objectContaining({ skip: true }));
    expect(getByTestId(NO_PRIVILEGES_TEST_ID)).toBeInTheDocument();
    expect(queryByTestId(CHILD_TEST_ID)).not.toBeInTheDocument();
  });

  it('still renders a non-alert document without alerts read privilege', () => {
    (useAlertsPrivileges as jest.Mock).mockReturnValue({ hasAlertsRead: false });
    const { getByTestId, queryByTestId } = renderProvider({ indexName: 'logs-endpoint' });

    expect(useEventDetails).toHaveBeenCalledWith(expect.objectContaining({ skip: false }));
    expect(queryByTestId(NO_PRIVILEGES_TEST_ID)).not.toBeInTheDocument();
    expect(getByTestId(CHILD_TEST_ID)).toBeInTheDocument();
  });

  it.each([
    ['id', { id: undefined }, eventDetails],
    ['indexName', { indexName: undefined }, eventDetails],
    ['scopeId', { scopeId: undefined }, eventDetails],
    ['dataAsNestedObject', {}, { ...eventDetails, dataAsNestedObject: null }],
    ['dataFormattedForFieldBrowser', {}, { ...eventDetails, dataFormattedForFieldBrowser: null }],
    ['searchHit', {}, { ...eventDetails, searchHit: undefined }],
  ])('renders the error state when %s is missing', (_, props, details) => {
    (useEventDetails as jest.Mock).mockReturnValue(details);
    const { getByTestId, queryByTestId } = renderProvider(props);
    expect(getByTestId(FLYOUT_ERROR_TEST_ID)).toBeInTheDocument();
    expect(queryByTestId(CHILD_TEST_ID)).not.toBeInTheDocument();
  });
});

describe('useDocumentDetailsContext', () => {
  it('throws when used outside of the provider', () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderHook(() => useDocumentDetailsContext())).toThrow(
      'DocumentDetailsContext can only be used within DocumentDetailsContext provider'
    );
  });
});
