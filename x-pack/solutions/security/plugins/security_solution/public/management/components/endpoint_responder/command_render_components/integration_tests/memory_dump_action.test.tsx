/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppContextTestRender } from '../../../../../common/mock/endpoint';
import { createAppRootMockRenderer } from '../../../../../common/mock/endpoint';
import type { UserEvent } from '@testing-library/user-event';
import userEvent from '@testing-library/user-event';
import type { ResponseActionAgentType } from '../../../../../../common/endpoint/service/response_actions/constants';
import { ENDPOINT_CAPABILITIES } from '../../../../../../common/endpoint/service/response_actions/constants';
import { responseActionsHttpMocks } from '../../../../mocks/response_actions_http_mocks';
import {
  ConsoleManagerTestComponent,
  getConsoleManagerMockRenderResultQueriesAndActions,
} from '../../../console/components/console_manager/mocks';
import { enterConsoleCommand, getConsoleSelectorsAndActionMock } from '../../../console/mocks';
import type {
  EndpointPrivileges,
  ResponseActionMemoryDumpOutputContent,
} from '../../../../../../common/endpoint/types';
import { getEndpointAuthzInitialStateMock } from '../../../../../../common/endpoint/service/authz/mocks';
import { getEndpointConsoleCommands } from '../..';
import React from 'react';
import { EndpointActionGenerator } from '../../../../../../common/endpoint/data_generators/endpoint_action_generator';
import { waitFor } from '@testing-library/react';
import { ExperimentalFeaturesService as _ExperimentalFeaturesService } from '../../../../../common/experimental_features_service';
import type { SupportedHostOsType } from '../../../../../../common/endpoint/constants';
import {
  EXPORT_PROVIDERS_ROUTE,
  MEMORY_DUMP_ROUTE,
} from '../../../../../../common/endpoint/constants';

jest.mock('../../../../../common/experimental_features_service');

const ExperimentalFeaturesServiceMock = _ExperimentalFeaturesService;

describe('Memory dump response action', () => {
  let mockedContext: AppContextTestRender;
  let user: UserEvent;
  let render: (
    agentType?: ResponseActionAgentType
  ) => Promise<ReturnType<AppContextTestRender['render']>>;
  let renderResult: ReturnType<AppContextTestRender['render']>;
  let apiMocks: ReturnType<typeof responseActionsHttpMocks>;
  let consoleManagerMockAccess: ReturnType<
    typeof getConsoleManagerMockRenderResultQueriesAndActions
  >;
  let endpointPrivileges: EndpointPrivileges;
  let hostPlatform: SupportedHostOsType;
  let capabilities: string[];

  beforeAll(() => {
    jest.useFakeTimers();
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    hostPlatform = 'linux';
    capabilities = [...ENDPOINT_CAPABILITIES];
    // Workaround for timeout via https://github.com/testing-library/user-event/issues/833#issuecomment-1171452841
    user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    mockedContext = createAppRootMockRenderer();
    apiMocks = responseActionsHttpMocks(mockedContext.coreStart.http);
    endpointPrivileges = { ...getEndpointAuthzInitialStateMock(), loading: false };
    render = async (agentType: ResponseActionAgentType = 'endpoint') => {
      renderResult = mockedContext.render(
        <ConsoleManagerTestComponent
          registerConsoleProps={() => {
            return {
              consoleProps: {
                'data-test-subj': 'test',
                commands: getEndpointConsoleCommands({
                  agentType,
                  endpointAgentId: 'a.b.c',
                  endpointCapabilities: capabilities,
                  endpointPrivileges,
                  platform: hostPlatform,
                }),
              },
            };
          }}
        />
      );

      consoleManagerMockAccess = getConsoleManagerMockRenderResultQueriesAndActions(
        user,
        renderResult
      );

      await consoleManagerMockAccess.clickOnRegisterNewConsole();
      await consoleManagerMockAccess.openRunningConsole();

      return renderResult;
    };
  });

  describe('and agent type is Endpoint', () => {
    beforeEach(() => {
      mockedContext.setExperimentalFlag({ responseActionsEndpointMemoryDump: true });
      (ExperimentalFeaturesServiceMock.get as jest.Mock).mockReturnValue({
        responseActionsEndpointMemoryDump: true,
      });
    });

    it('should error when feature flag is disabled', async () => {
      (ExperimentalFeaturesServiceMock.get as jest.Mock).mockReturnValue({
        responseActionsEndpointMemoryDump: false,
      });
      mockedContext.setExperimentalFlag({ responseActionsEndpointMemoryDump: false });
      await render();
      await enterConsoleCommand(renderResult, user, 'memory-dump --kernel');

      expect(renderResult.getByTestId('test-unknownCommandError').textContent).toEqual(
        'Unsupported text/command' +
          'The text you entered memory-dump --kernel is unsupported! ' +
          'Click  Help or type help for assistance.'
      );
    });

    it('should call memory dump api with expected payload', async () => {
      await render();
      await enterConsoleCommand(renderResult, user, 'memory-dump --kernel');

      await waitFor(() => {
        expect(apiMocks.responseProvider.memoryDump).toHaveBeenCalledWith({
          body: '{"agent_type":"endpoint","endpoint_ids":["a.b.c"],"parameters":{"type":"kernel"}}',
          path: MEMORY_DUMP_ROUTE,
          version: '2023-10-31',
        });
      });
    });

    it('should display results when action completes', async () => {
      apiMocks.responseProvider.actionDetails.mockReturnValue({
        data: new EndpointActionGenerator('seed').generateActionDetails({
          agents: ['a.b.c'],
          command: 'memory-dump',
        }),
      });
      await render();
      await enterConsoleCommand(renderResult, user, 'memory-dump --kernel');

      await waitFor(() => {
        expect(renderResult.getByTestId('memoryDump-success')).toBeTruthy();
      });

      expect(renderResult.getByTestId('memoryDump-actionResult-hostStatus')).toHaveTextContent(
        'memory-dump completed successfully'
      );
      expect(
        renderResult.getByTestId('memoryDump-actionResult-memoryDumpResults-success')
      ).toHaveTextContent('Memory dump file was created on host:');
    });

    it('should display pending status while action is not yet complete', async () => {
      apiMocks.responseProvider.actionDetails.mockReturnValue({
        data: new EndpointActionGenerator('seed').generateActionDetails({
          agents: ['a.b.c'],
          command: 'memory-dump',
          isCompleted: false,
          wasSuccessful: false,
          agentState: {
            'a.b.c': { isCompleted: false, wasSuccessful: false },
          },
        }),
      });
      await render();
      await enterConsoleCommand(renderResult, user, 'memory-dump --kernel');

      await waitFor(() => {
        expect(apiMocks.responseProvider.actionDetails).toHaveBeenCalled();
      });

      await waitFor(() => {
        expect(renderResult.getByTestId('memoryDump-pending')).toBeTruthy();
      });

      expect(renderResult.getByTestId('memoryDump-actionResult-hostStatus')).toHaveTextContent(
        'memory-dump is pending'
      );
    });

    it('should display failure when action completes with errors', async () => {
      apiMocks.responseProvider.actionDetails.mockReturnValue({
        data: new EndpointActionGenerator('seed').generateActionDetails({
          agents: ['a.b.c'],
          command: 'memory-dump',
          wasSuccessful: false,
          errors: ['memory dump failed on host'],
          agentState: {
            'a.b.c': { wasSuccessful: false, errors: ['memory dump failed on host'] },
          },
        }),
      });
      await render();
      await enterConsoleCommand(renderResult, user, 'memory-dump --kernel');

      await waitFor(() => {
        expect(renderResult.getByTestId('memoryDump-actionFailure')).toBeTruthy();
      });

      expect(renderResult.getByTestId('memoryDump-actionResult-hostStatus')).toHaveTextContent(
        'memory-dump failed'
      );
      expect(
        renderResult.getByTestId(
          'memoryDump-actionResult-memoryDumpResults-failure-response-action-failure-info'
        )
      ).toHaveTextContent('memory dump failed on host');
    });

    it.each`
      code                                             | message
      ${'ra_memory-dump_error_too-big'}                | ${'The memory dump is too large to upload'}
      ${'ra_memory-dump_error_upload-timeout'}         | ${'Memory dump upload timed out'}
      ${'ra_memory-dump_error_upload-api-unreachable'} | ${'The upload service is unreachable'}
    `('should display message for response code $code', async ({ code, message }) => {
      apiMocks.responseProvider.actionDetails.mockReturnValue({
        data: new EndpointActionGenerator(
          'seed'
        ).generateActionDetails<ResponseActionMemoryDumpOutputContent>({
          agents: ['a.b.c'],
          command: 'memory-dump',
          wasSuccessful: false,
          agentState: { 'a.b.c': { wasSuccessful: false } },
          outputs: { 'a.b.c': { type: 'json', content: { code } } },
        }),
      });
      await render();
      await enterConsoleCommand(renderResult, user, 'memory-dump --kernel');

      await waitFor(() => {
        expect(renderResult.getByTestId('memoryDump-actionFailure')).toBeTruthy();
      });

      expect(
        renderResult.getByTestId(
          'memoryDump-actionResult-memoryDumpResults-failure-response-action-failure-info'
        )
      ).toHaveTextContent(message);
    });

    it.each`
      arg           | value
      ${'pid'}      | ${234}
      ${'entityId'} | ${'some-entity-id'}
    `('should error when $arg is used with --type=kernel', async ({ arg, value }) => {
      await render();
      await enterConsoleCommand(renderResult, user, `memory-dump --kernel --${arg}=${value}`);

      expect(renderResult.getByTestId('test-validationError-message').textContent).toEqual(
        '"pid" and "entityId" arguments are not supported for "kernel" memory dumps'
      );
    });

    it('should error when type is process but no pid or entity id entered', async () => {
      await render();
      await enterConsoleCommand(renderResult, user, `memory-dump --process`);

      expect(renderResult.getByTestId('test-badArgument-message').textContent).toEqual(
        'Argument --process requires (only) one of the following arguments: --entityId, --pid'
      );
    });

    it('should error when doing a kernel memory dump on MAC host', async () => {
      hostPlatform = 'macos';
      capabilities = capabilities.filter((value) => value !== 'memdump_kernel');
      await render();
      await enterConsoleCommand(renderResult, user, `memory-dump --kernel`);

      expect(renderResult.getByTestId('test-badArgument-message').textContent).toEqual(
        'Invalid argument value: --kernel. "kernel" memory dump type is not currently supported for this host OS type (macos)'
      );
    });

    it('should disable command if endpoint does not support memory dump', async () => {
      capabilities = capabilities.filter(
        (value) => value !== 'memdump_process' && value !== 'memdump_kernel'
      );
      await render();
      await enterConsoleCommand(renderResult, user, `memory-dump --process --pid=123`);

      expect(renderResult.getByTestId('test-badArgument-message').textContent).toEqual(
        'Invalid argument value: --process. "process" memory dump type is not currently supported for this host OS type (linux)'
      );
    });

    it('should error if PID is not a number', async () => {
      await render();
      await enterConsoleCommand(renderResult, user, `memory-dump --process --pid="some-number"`);

      expect(renderResult.getByTestId('test-badArgument-message').textContent).toEqual(
        'Argument --pid value must be a number'
      );
    });

    it('should error is entity id is empty string', async () => {
      await render();
      await enterConsoleCommand(renderResult, user, `memory-dump --process --entityId="    "`);

      expect(renderResult.getByTestId('test-badArgument-message').textContent).toEqual(
        'Argument --entityId must have a value'
      );
    });

    it('should show correct help content when kernel memory dump is not supported', async () => {
      capabilities = capabilities.filter((value) => value !== 'memdump_kernel');
      await render();
      await enterConsoleCommand(renderResult, user, `memory-dump --help`);

      expect(renderResult.getByTestId('test-helpOutput')).toHaveTextContent(
        '--kernel - Generates a kernel memory dump (NOTE: not currently supported for this host type)'
      );
    });

    it('should show correct help content when process memory dump is not supported', async () => {
      capabilities = capabilities.filter((value) => value !== 'memdump_process');
      await render();
      await enterConsoleCommand(renderResult, user, `memory-dump --help`);

      expect(renderResult.getByTestId('test-helpOutput')).toHaveTextContent(
        '--process - Generates memory dump for a process (NOTE: not currently supported for this host type)'
      );
    });

    describe('and --raw argument', () => {
      beforeEach(() => {
        mockedContext.setExperimentalFlag({ responseActionsEndpointMemoryDumpRaw: true });
        (ExperimentalFeaturesServiceMock.get as jest.Mock).mockReturnValue({
          responseActionsEndpointMemoryDump: true,
          responseActionsEndpointMemoryDumpRaw: true,
        });
      });

      it('should treat --raw as an unsupported argument when feature flag is disabled', async () => {
        (ExperimentalFeaturesServiceMock.get as jest.Mock).mockReturnValue({
          responseActionsEndpointMemoryDump: true,
          responseActionsEndpointMemoryDumpRaw: false,
        });
        mockedContext.setExperimentalFlag({ responseActionsEndpointMemoryDumpRaw: false });
        await render();
        await enterConsoleCommand(renderResult, user, 'memory-dump --raw');

        expect(renderResult.getByTestId('test-badArgument-message').textContent).toEqual(
          'The following memory-dump argument is not supported by this command: --raw'
        );
      });

      it('should call memory dump api with raw type payload', async () => {
        await render();
        await enterConsoleCommand(renderResult, user, 'memory-dump --raw');

        await waitFor(() => {
          expect(apiMocks.responseProvider.memoryDump).toHaveBeenCalledWith({
            body: '{"agent_type":"endpoint","endpoint_ids":["a.b.c"],"parameters":{"type":"raw"}}',
            path: MEMORY_DUMP_ROUTE,
            version: '2023-10-31',
          });
        });
      });

      it.each`
        arg           | value
        ${'pid'}      | ${234}
        ${'entityId'} | ${'some-entity-id'}
      `('should error when $arg is used with --raw', async ({ arg, value }) => {
        await render();
        await enterConsoleCommand(renderResult, user, `memory-dump --raw --${arg}=${value}`);

        expect(renderResult.getByTestId('test-validationError-message').textContent).toEqual(
          '"pid" and "entityId" arguments are not supported for "raw" memory dumps'
        );
      });

      it('should show --raw in help when memdump_raw capability is present', async () => {
        await render();
        await enterConsoleCommand(renderResult, user, 'memory-dump --help');

        expect(renderResult.getByTestId('test-helpOutput')).toHaveTextContent(
          '--raw - Generates a raw memory dump'
        );
      });

      it('should not show --raw in help when memdump_raw capability is absent', async () => {
        capabilities = capabilities.filter((value) => value !== 'memdump_raw');
        await render();
        await enterConsoleCommand(renderResult, user, 'memory-dump --help');

        expect(renderResult.getByTestId('test-helpOutput')).not.toHaveTextContent('--raw');
      });

      it('should treat --raw as an unsupported argument when memdump_raw capability is absent', async () => {
        capabilities = capabilities.filter((value) => value !== 'memdump_raw');
        await render();
        await enterConsoleCommand(renderResult, user, 'memory-dump --raw');

        expect(renderResult.getByTestId('test-badArgument-message').textContent).toEqual(
          'The following memory-dump argument is not supported by this command: --raw'
        );
      });
    });

    describe('and --export argument', () => {
      beforeEach(() => {
        (ExperimentalFeaturesServiceMock.get as jest.Mock).mockReturnValue({
          responseActionsEndpointMemoryDump: true,
          responseActionsEndpointFileExport: true,
        });
      });

      it('should send the selected storage provider as `parameters.export`', async () => {
        await render();
        await enterConsoleCommand(renderResult, user, 'memory-dump --kernel --export', {
          inputOnly: true,
        });

        await waitFor(() => {
          expect(apiMocks.responseProvider.exportProviders).toHaveBeenCalledWith({
            path: EXPORT_PROVIDERS_ROUTE,
            query: { agentId: 'a.b.c' },
            version: '1',
          });
        });
        await waitFor(() =>
          user.click(
            renderResult.getAllByTestId('exportProviderSelector-memory-dump-0-provider')[0]
          )
        );
        await waitFor(() => {
          expect(
            renderResult.queryByTestId('exportProviderSelector-memory-dump-0-popoverPanel')
          ).toBeNull();
        });
        getConsoleSelectorsAndActionMock(renderResult, user).submitCommand();

        await waitFor(() => {
          expect(apiMocks.responseProvider.memoryDump).toHaveBeenCalledWith({
            body: '{"agent_type":"endpoint","endpoint_ids":["a.b.c"],"parameters":{"type":"kernel","export":"azure-1"}}',
            path: MEMORY_DUMP_ROUTE,
            version: '2023-10-31',
          });
        });
      });

      it('should not include `export` in the request body when --export is not used', async () => {
        await render();
        await enterConsoleCommand(renderResult, user, 'memory-dump --kernel');

        await waitFor(() => {
          expect(apiMocks.responseProvider.memoryDump).toHaveBeenCalledWith({
            body: '{"agent_type":"endpoint","endpoint_ids":["a.b.c"],"parameters":{"type":"kernel"}}',
            path: MEMORY_DUMP_ROUTE,
            version: '2023-10-31',
          });
        });
      });

      it('should show --export in help when the `file_export` capability is present', async () => {
        await render();
        await enterConsoleCommand(renderResult, user, 'memory-dump --help');

        expect(renderResult.getByTestId('test-helpOutput')).toHaveTextContent(
          "--export - Export the memory dump to a storage provider from the host's Elastic Defend policy"
        );
      });

      it('should not show or accept --export when the `file_export` capability is absent', async () => {
        capabilities = capabilities.filter((value) => value !== 'file_export');
        await render();
        await enterConsoleCommand(renderResult, user, 'memory-dump --help');

        expect(renderResult.getByTestId('test-helpOutput')).not.toHaveTextContent('--export');

        await enterConsoleCommand(renderResult, user, 'memory-dump --kernel --export');

        expect(renderResult.getByTestId('test-badArgument-message').textContent).toEqual(
          'The following memory-dump argument is not supported by this command: --export'
        );
      });

      it('should not show or accept --export when the feature flag is disabled', async () => {
        (ExperimentalFeaturesServiceMock.get as jest.Mock).mockReturnValue({
          responseActionsEndpointMemoryDump: true,
          responseActionsEndpointFileExport: false,
        });
        await render();
        await enterConsoleCommand(renderResult, user, 'memory-dump --help');

        expect(renderResult.getByTestId('test-helpOutput')).not.toHaveTextContent('--export');

        await enterConsoleCommand(renderResult, user, 'memory-dump --kernel --export');

        expect(renderResult.getByTestId('test-badArgument-message').textContent).toEqual(
          'The following memory-dump argument is not supported by this command: --export'
        );
      });
    });
  });
});
