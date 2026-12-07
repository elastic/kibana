/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  HOST_METADATA_LIST_ROUTE,
  HostStatus,
  endpoint_service_response_actions_constants_RESPONSE_ACTION_AGENT_TYPE as RESPONSE_ACTION_AGENT_TYPE,
  endpoint_service_response_actions_constants_RESPONSE_ACTIONS_ALERT_AGENT_ID_FIELDS as RESPONSE_ACTIONS_ALERT_AGENT_ID_FIELDS,
} from '@kbn/security-solution-endpoint-common';
import type {
  UseWithResponderActionDataFromAlertProps,
  ResponderActionData,
  UseResponderActionDataProps,
} from './use_responder_action_data';
import {
  useResponderActionData,
  useWithResponderActionDataFromAlert,
} from './use_responder_action_data';
import type { TimelineEventsDetailsItem } from '@kbn/securitysolution-timeline-search-strategy';
import type { ICPSManager } from '@kbn/cps-utils';
import {
  HOST_ENDPOINT_UNENROLLED_TOOLTIP,
  HOST_ON_LINKED_PROJECT_TOOLTIP,
  LOADING_ENDPOINT_DATA_TOOLTIP,
  METADATA_API_ERROR_TOOLTIP,
  NOT_FROM_ENDPOINT_HOST_TOOLTIP,
} from './translations';
import type { AppContextTestRender } from '../../../../mock/endpoint';
import { createAppRootMockRenderer, endpointAlertDataMock } from '../../../../mock/endpoint';

import { endpointMetadataHttpMocks } from '../../../../../management/pages/endpoint_hosts/mocks';
import type { RenderHookResult } from '@testing-library/react';
import { waitFor, act } from '@testing-library/react';
import { createHttpFetchError } from '@kbn/core-http-browser-mocks';
import { getAgentTypeName } from '../../../../translations';
import { ALERT_EVENT_DATA_MISSING_AGENT_ID_FIELD } from '../../../../hooks/endpoint/use_alert_response_actions_support';

describe('use responder action data hooks', () => {
  let appContextMock: AppContextTestRender;
  let onClickMock: UseWithResponderActionDataFromAlertProps['onClick'];

  const getExpectedResponderActionData = (
    overrides: Partial<ResponderActionData> = {}
  ): ResponderActionData => {
    return {
      isDisabled: false,
      tooltip: undefined,
      handleResponseActionsClick: expect.any(Function),
      ...overrides,
    };
  };

  // The linked-project guard only runs on CPS-enabled deployments, which the client detects via the
  // presence of `cps.cpsManager`. Tests exercising that path must enable it explicitly.
  const enableCps = () => {
    appContextMock.startServices.cps = {
      cpsManager: { whenReady: jest.fn().mockResolvedValue(undefined) } as unknown as ICPSManager,
      isTierEligible: true,
    };
  };

  beforeEach(() => {
    appContextMock = createAppRootMockRenderer();
    onClickMock = jest.fn();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('useWithResponderActionDataFromAlert() hook', () => {
    let renderHook: () => RenderHookResult<
      ResponderActionData,
      UseWithResponderActionDataFromAlertProps
    >;
    let alertDetailItemData: TimelineEventsDetailsItem[];

    beforeEach(() => {
      renderHook = () => {
        return appContextMock.renderHook(() =>
          useWithResponderActionDataFromAlert({
            eventData: alertDetailItemData,
            onClick: onClickMock,
          })
        );
      };
    });

    describe('Common behaviours', () => {
      it('should show action as disabled if agent does not support response actions', () => {
        alertDetailItemData = endpointAlertDataMock.generateAlertDetailsItemDataForAgentType('foo');

        expect(renderHook().result.current).toEqual(
          getExpectedResponderActionData({
            isDisabled: true,
            tooltip: NOT_FROM_ENDPOINT_HOST_TOOLTIP,
          })
        );
      });

      it('should call `onClick()` function prop when is pass to the hook', () => {
        alertDetailItemData = endpointAlertDataMock.generateSentinelOneAlertDetailsItemData();
        const { result } = renderHook();
        act(() => {
          result.current.handleResponseActionsClick();
        });

        expect(onClickMock).toHaveBeenCalled();
      });

      it('should NOT call `onClick` if the action is disabled', () => {
        alertDetailItemData = endpointAlertDataMock.generateAlertDetailsItemDataForAgentType('foo');
        const { result } = renderHook();
        act(() => {
          result.current.handleResponseActionsClick();
        });

        expect(onClickMock).not.toHaveBeenCalled();
      });

      it.each([...RESPONSE_ACTION_AGENT_TYPE])(
        'should show action disabled with tooltip for %s if agent id field is missing',
        (agentType) => {
          const agentTypeField = RESPONSE_ACTIONS_ALERT_AGENT_ID_FIELDS[agentType][0];
          alertDetailItemData = endpointAlertDataMock.generateAlertDetailsItemDataForAgentType(
            agentType,
            {
              [agentTypeField]: undefined,
            }
          );

          expect(renderHook().result.current).toEqual(
            getExpectedResponderActionData({
              isDisabled: true,
              tooltip: ALERT_EVENT_DATA_MISSING_AGENT_ID_FIELD(
                getAgentTypeName(agentType),
                agentTypeField
              ),
            })
          );
        }
      );
    });

    describe('and agentType is NOT Endpoint', () => {
      beforeEach(() => {
        alertDetailItemData = endpointAlertDataMock.generateSentinelOneAlertDetailsItemData();
      });

      it('should show action when agentType is supported', () => {
        expect(renderHook().result.current).toEqual(getExpectedResponderActionData());
      });

      it('should NOT call the endpoint host metadata api', () => {
        renderHook();
        const wasMetadataApiCalled = appContextMock.coreStart.http.get.mock.calls.some(([path]) => {
          return (path as unknown as string).includes(HOST_METADATA_LIST_ROUTE);
        });

        expect(wasMetadataApiCalled).toBe(false);
      });
    });

    describe('and agentType IS Endpoint', () => {
      let metadataApiMocks: ReturnType<typeof endpointMetadataHttpMocks>;

      beforeEach(() => {
        alertDetailItemData = endpointAlertDataMock.generateEndpointAlertDetailsItemData();
        metadataApiMocks = endpointMetadataHttpMocks(appContextMock.coreStart.http);
      });

      it('should show action disabled with tooltip while retrieving host metadata', () => {
        expect(renderHook().result.current).toEqual(
          getExpectedResponderActionData({
            isDisabled: true,
            tooltip: LOADING_ENDPOINT_DATA_TOOLTIP,
          })
        );
      });

      it('should show action enabled if host metadata was retrieved and host is enrolled', async () => {
        const { result } = renderHook();
        await waitFor(() => expect(result.current.isDisabled).toBe(false));

        expect(result.current).toEqual(getExpectedResponderActionData());
      });

      it('should show action disabled when the alert host is from a linked project (CPS), even if metadata was retrieved', () => {
        enableCps();
        alertDetailItemData = endpointAlertDataMock.generateEndpointAlertDetailsItemData({
          'kibana.alert.ancestors.index': {
            category: 'kibana',
            field: 'kibana.alert.ancestors.index',
            values: ['linked_local_project:.ds-logs-endpoint.events-default'],
            originalValue: ['linked_local_project:.ds-logs-endpoint.events-default'],
            isObjectArray: false,
          },
        });

        expect(renderHook().result.current).toEqual(
          getExpectedResponderActionData({
            isDisabled: true,
            tooltip: HOST_ON_LINKED_PROJECT_TOOLTIP,
          })
        );
      });

      it('should NOT open the response console for a host from a linked project', () => {
        enableCps();
        alertDetailItemData = endpointAlertDataMock.generateEndpointAlertDetailsItemData({
          'kibana.alert.ancestors.index': {
            category: 'kibana',
            field: 'kibana.alert.ancestors.index',
            values: ['linked_local_project:.ds-logs-endpoint.events-default'],
            originalValue: ['linked_local_project:.ds-logs-endpoint.events-default'],
            isObjectArray: false,
          },
        });

        const { result } = renderHook();
        act(() => {
          result.current.handleResponseActionsClick();
        });

        expect(onClickMock).not.toHaveBeenCalled();
      });

      it('should keep the action enabled for a non-local ancestor index when CPS is disabled', async () => {
        alertDetailItemData = endpointAlertDataMock.generateEndpointAlertDetailsItemData({
          'kibana.alert.ancestors.index': {
            category: 'kibana',
            field: 'kibana.alert.ancestors.index',
            values: ['linked_local_project:.ds-logs-endpoint.events-default'],
            originalValue: ['linked_local_project:.ds-logs-endpoint.events-default'],
            isObjectArray: false,
          },
        });

        const { result } = renderHook();
        await waitFor(() => expect(result.current.isDisabled).toBe(false));

        expect(result.current).toEqual(getExpectedResponderActionData());
      });

      it('should keep the action enabled when the ancestor index is local', async () => {
        alertDetailItemData = endpointAlertDataMock.generateEndpointAlertDetailsItemData({
          'kibana.alert.ancestors.index': {
            category: 'kibana',
            field: 'kibana.alert.ancestors.index',
            values: ['.ds-logs-endpoint.events-default'],
            originalValue: ['.ds-logs-endpoint.events-default'],
            isObjectArray: false,
          },
        });

        const { result } = renderHook();
        await waitFor(() => expect(result.current.isDisabled).toBe(false));

        expect(result.current).toEqual(getExpectedResponderActionData());
      });

      it('should show action disabled if host was not found', async () => {
        metadataApiMocks.responseProvider.metadataDetails.mockImplementation(() => {
          throw createHttpFetchError('Not found', undefined, undefined, undefined, {
            statusCode: 404,
          });
        });

        const { result } = renderHook();

        await waitFor(() => expect(result.current.tooltip).not.toEqual('Loading'));

        expect(result.current).toEqual(
          getExpectedResponderActionData({
            isDisabled: true,
            tooltip: NOT_FROM_ENDPOINT_HOST_TOOLTIP,
          })
        );
      });

      it('should show action as disabled with tooltip when host is found, but has a status of unenrolled', async () => {
        const hostMetadata = {
          ...metadataApiMocks.responseProvider.metadataDetails(),
          host_status: HostStatus.UNENROLLED,
        };
        metadataApiMocks.responseProvider.metadataDetails.mockReturnValue(hostMetadata);

        const { result } = renderHook();
        await waitFor(() => expect(result.current.tooltip).not.toEqual('Loading'));

        expect(result.current).toEqual(
          getExpectedResponderActionData({
            isDisabled: true,
            tooltip: HOST_ENDPOINT_UNENROLLED_TOOLTIP,
          })
        );
      });

      it('should show action disabled if a metadata API error was encountered', async () => {
        metadataApiMocks.responseProvider.metadataDetails.mockImplementation(() => {
          throw createHttpFetchError('Server error', undefined, undefined, undefined, {
            statusCode: 500,
          });
        });
        const { result } = renderHook();
        await waitFor(() => expect(result.current.tooltip).not.toEqual('Loading'));

        expect(result.current).toEqual(
          getExpectedResponderActionData({
            isDisabled: true,
            tooltip: METADATA_API_ERROR_TOOLTIP,
          })
        );
      });
    });
  });

  describe('useResponderActionData() hook', () => {
    let hookProps: UseResponderActionDataProps;
    let renderHook: () => RenderHookResult<ResponderActionData, UseResponderActionDataProps>;

    beforeEach(() => {
      endpointMetadataHttpMocks(appContextMock.coreStart.http);
      hookProps = {
        agentId: 'agent-123',
        agentType: 'endpoint',
        onClick: onClickMock,
      };
      renderHook = () => {
        return appContextMock.renderHook(() => useResponderActionData(hookProps));
      };
    });

    it('should show action enabled when agentType is Endpoint and host is enabled', async () => {
      const { result } = renderHook();
      await waitFor(() => expect(result.current.isDisabled).toBe(false));

      expect(result.current).toEqual(getExpectedResponderActionData());
    });

    it('should show action disabled if agent type is not Endpoint', () => {
      hookProps.agentType = 'crowdstrike';

      expect(renderHook().result.current).toEqual(
        getExpectedResponderActionData({
          isDisabled: true,
          tooltip: NOT_FROM_ENDPOINT_HOST_TOOLTIP,
        })
      );
    });

    it('should call `onClick` prop when action is enabled', async () => {
      const { result } = renderHook();

      await waitFor(() => expect(result.current.isDisabled).toBe(false));

      act(() => {
        result.current.handleResponseActionsClick();
      });

      expect(onClickMock).toHaveBeenCalled();
    });

    it('should not call `onCLick` prop when action is disabled', () => {
      hookProps.agentType = 'sentinel_one';
      const { result } = renderHook();

      act(() => {
        result.current.handleResponseActionsClick();
      });

      expect(onClickMock).not.toHaveBeenCalled();
    });
  });
});
