/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, act, screen, fireEvent } from '@testing-library/react';
import type { FormHook } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import { Form, UseArray, useForm } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import { TestProviders } from '../../common/mock';
import { ResponseActionsList } from './response_actions_list';
import { useUserPrivileges } from '../../common/components/user_privileges';
import { getUserPrivilegesMockDefaultValue } from '../../common/components/user_privileges/__mocks__';
import { getEndpointPrivilegesInitialStateMock } from '../../common/components/user_privileges/endpoint/mocks';

// Osquery card bodies that were (re)mounted, to detect remounts of the cards that should survive
const mockMountedOsqueryBodies: string[] = [];

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => ({}),
}));
jest.mock('../rule_management/logic', () => ({ useRule: () => ({}) }));
jest.mock('../../common/components/user_privileges');
// The script selector clears a saved script it can't find in the list, so the list must include ours
jest.mock('../../management/hooks/custom_scripts/use_get_custom_scripts', () => ({
  useGetCustomScripts: () => ({
    isFetched: true,
    isFetching: false,
    data: [
      {
        id: 'my-script',
        name: 'My script',
        meta: { id: 'my-script', name: 'My script', platform: ['linux'] },
      },
    ],
  }),
}));
jest.mock('../../common/hooks/use_experimental_features', () => ({
  useIsExperimentalFeatureEnabled: () => true,
}));
// The Osquery card renders its field only on a render after it mounts, usually the one after its
// installation status request settles. The tests decide when that request settles.
const mockOsqueryStatus = { settled: Promise.resolve() };
jest.mock('../../common/lib/kibana', () => {
  const { useState, useEffect } = jest.requireActual('react');

  const useFetchStatus = () => {
    const [loading, setLoading] = useState(true);
    useEffect(() => {
      let isActive = true;
      mockOsqueryStatus.settled.then(() => isActive && setLoading(false));
      return () => {
        isActive = false;
      };
    }, []);
    return { loading, disabled: false, permissionDenied: false };
  };

  return {
    ...jest.requireActual('../../common/lib/kibana'),
    useKibana: () => ({
      services: {
        docLinks: { links: { securitySolution: { responseActions: '' } } },
        osquery: { fetchInstallationStatus: useFetchStatus },
        application: { capabilities: { osquery: { writeLiveQueries: true } } },
      },
    }),
  };
});

jest.mock('../../common/hooks/use_upselling', () => ({ useUpsellingComponent: () => null }));

// The real inner form comes from the osquery plugin. Like it, this one shows the query of its
// field and keeps its own state initialized once when it mounts, so a remount would be visible.
jest.mock('./osquery/osquery_response_action_form_field', () => {
  const { useState, useEffect } = jest.requireActual('react');

  interface QueryFieldProps {
    field: { value?: { query: string }; setValue: (value: { query: string }) => void };
  }
  const ResponseActionFormField = ({ field }: QueryFieldProps) => {
    const [query, setQuery] = useState(field.value?.query ?? '');
    useEffect(() => {
      mockMountedOsqueryBodies.push('osquery');
    }, []);
    return (
      <input
        data-test-subj="query"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          field.setValue({ query: event.target.value });
        }}
      />
    );
  };

  return { ResponseActionFormField };
});

const osquery = (query: string) => ({ actionTypeId: '.osquery', params: { query } });
const isolate = { actionTypeId: '.endpoint', params: { command: 'isolate' } };
const isolateWithComment = {
  actionTypeId: '.endpoint',
  params: { command: 'isolate', comment: 'Keep this isolation comment' },
};
const suspendProcess = {
  actionTypeId: '.endpoint',
  params: { command: 'suspend-process', config: { overwrite: true, field: '' } },
};
const runscript = {
  actionTypeId: '.endpoint',
  params: {
    command: 'runscript',
    config: {
      linux: { scriptId: 'my-script', scriptInput: '--verbose', timeout: 60 },
      macos: { scriptId: '', scriptInput: '', timeout: undefined },
      windows: { scriptId: '', scriptInput: '', timeout: undefined },
    },
  },
};
const killProcess = {
  actionTypeId: '.endpoint',
  params: {
    command: 'kill-process',
    comment: 'Kill it',
    config: { overwrite: false, field: 'process.entity_id', kill_descendants: true },
  },
};

describe('ResponseActionsList: removing a card', () => {
  let form: FormHook;

  const renderCards = (responseActions?: object[]) => {
    const Cards = () => {
      ({ form } = useForm({ defaultValue: { responseActions } }));
      return (
        <Form form={form}>
          <UseArray path="responseActions" initialNumberOfItems={0}>
            {({ items, addItem, removeItem }) => (
              <>
                <button type="button" data-test-subj="add" onClick={addItem} />
                <ResponseActionsList items={items} removeItem={removeItem} />
              </>
            )}
          </UseArray>
        </Form>
      );
    };

    render(
      <TestProviders>
        <Cards />
      </TestProviders>
    );
  };

  // Runs the action and lets the form settle: effects, and the form data update that the form
  // sends on a resolved Promise.
  const run = (action: () => void = () => {}) =>
    act(async () => {
      action();
    });

  const setValue = (path: string, value: unknown) => run(() => form.setFieldValue(path, value));

  const addCard = async (index: number, actionTypeId: string) => {
    await run(() => fireEvent.click(screen.getByTestId('add')));
    await setValue(`responseActions[${index}].actionTypeId`, actionTypeId);
  };

  const addOsqueryCard = async (index: number, query: string) => {
    await addCard(index, '.osquery');
    const [newQueryInput] = screen.getAllByTestId('query').slice(-1);
    await run(() => fireEvent.change(newQueryInput, { target: { value: query } }));
  };

  const addDefendCard = async (index: number, command: string) => {
    await addCard(index, '.endpoint');
    await setValue(`responseActions[${index}].params.command`, command);
  };

  // Set through the form: the EUI select and combo box are impractical to drive in jsdom
  const configureKillProcess = async (index: number) => {
    await setValue(`responseActions[${index}].params.config.overwrite`, false);
    await setValue(`responseActions[${index}].params.config.field`, 'process.entity_id');
    await setValue(`responseActions[${index}].params.config.kill_descendants`, true);
    await setValue(`responseActions[${index}].params.comment`, 'Kill it');
  };

  const removeCard = async (index: number) => {
    mockMountedOsqueryBodies.length = 0;
    await run(() => fireEvent.click(screen.getAllByTestId('remove-response-action')[index]));
  };

  describe('saved rule', () => {
    it.each([
      ['Defend above Osquery', [isolateWithComment, osquery('A')], [osquery('A')], 0],
      ['Osquery above Defend', [osquery('A'), isolateWithComment], [isolateWithComment], 0],
      [
        'Defend above two Osquery',
        [isolateWithComment, osquery('A'), osquery('B')],
        [osquery('A'), osquery('B')],
        0,
      ],
      ['Isolate above Kill process', [isolate, killProcess], [killProcess], 0],
      [
        'Osquery above Isolate and Kill process',
        [osquery('A'), isolateWithComment, killProcess],
        [isolateWithComment, killProcess],
        0,
      ],
      [
        'Suspend process between Isolate and Kill process',
        [isolate, suspendProcess, killProcess],
        [isolate, killProcess],
        1,
      ],
      ['Kill process above Runscript', [killProcess, runscript], [runscript], 0],
    ])('%s: removing a card', async (_, saved, expected, removedIndex) => {
      renderCards(saved);
      await run();

      await removeCard(removedIndex);

      expect(mockMountedOsqueryBodies).toEqual([]);
      expect(form.getFormData().responseActions).toEqual(expected);
    });

    it('keeps the Osquery query when a card above is removed before its field mounts', async () => {
      let settleStatus = () => {};
      mockOsqueryStatus.settled = new Promise((resolve) => {
        settleStatus = resolve;
      });
      try {
        renderCards([isolateWithComment, osquery('A')]);
        await run();

        await removeCard(0);
        await run(settleStatus);

        expect(screen.getByTestId('query')).toHaveValue('A');
        expect(form.getFormData().responseActions).toEqual([osquery('A')]);
      } finally {
        mockOsqueryStatus.settled = Promise.resolve();
      }
    });
  });

  describe('saved rule: fields mounted after a card above is removed', () => {
    it.each([
      ['suspend-process', { overwrite: true }],
      ['kill-process', { overwrite: true, kill_descendants: false }],
    ])(
      'uses the defaults, not the removed card settings, when the command changes to %s',
      async (command, expectedConfig) => {
        renderCards([killProcess, isolate]);
        await run();
        await removeCard(0);

        await setValue('responseActions[0].params.command', command);

        expect(screen.getByTestId('config-overwrite-toggle')).toBeChecked();
        expect(form.getFormData().responseActions[0].params.config).toEqual(expectedConfig);
      }
    );

    it('keeps the saved settings of a card that has not moved when its fields remount', async () => {
      renderCards([isolate, killProcess]);
      await run();

      await setValue('responseActions[1].params.command', 'isolate');
      await setValue('responseActions[1].params.command', 'kill-process');

      expect(screen.getByTestId('config-overwrite-toggle')).not.toBeChecked();
      expect(form.getFormData().responseActions[1].params.config).toEqual(
        killProcess.params.config
      );
    });
    it('uses the defaults for a moved card whose fields remount, not its own saved settings', async () => {
      renderCards([isolate, killProcess]);
      await run();
      await removeCard(0);

      await setValue('responseActions[0].params.command', 'isolate');
      await setValue('responseActions[0].params.command', 'kill-process');

      expect(screen.getByTestId('config-overwrite-toggle')).toBeChecked();
    });
  });

  describe('new cards', () => {
    it('keeps the Defend action and comment when the Osquery card above it is removed', async () => {
      renderCards();
      await addOsqueryCard(0, 'A');
      await addDefendCard(1, 'isolate');
      await setValue('responseActions[1].params.comment', 'Keep this isolation comment');

      await removeCard(0);

      expect(form.getFormData().responseActions).toEqual([isolateWithComment]);
    });

    it('keeps the Osquery query when the Defend card above it is removed', async () => {
      renderCards();
      await addDefendCard(0, 'isolate');
      await addOsqueryCard(1, 'A');

      await removeCard(0);

      expect(mockMountedOsqueryBodies).toEqual([]);
      expect(form.getFormData().responseActions).toEqual([osquery('A')]);
    });

    it('keeps the kill process settings when the isolate card above it is removed', async () => {
      renderCards();
      await addDefendCard(0, 'isolate');
      await addDefendCard(1, 'kill-process');
      await configureKillProcess(1);

      await removeCard(0);

      expect(form.getFormData().responseActions).toEqual([killProcess]);
    });

    it('keeps the kill process settings when the middle card is removed', async () => {
      renderCards();
      await addDefendCard(0, 'isolate');
      await addDefendCard(1, 'suspend-process');
      await addDefendCard(2, 'kill-process');
      await configureKillProcess(2);

      await removeCard(1);

      expect(form.getFormData().responseActions).toEqual([isolate, killProcess]);
    });

    it('lets you add a new card after removing one', async () => {
      renderCards();
      await addDefendCard(0, 'isolate');
      await addOsqueryCard(1, 'A');

      await removeCard(0);
      await addDefendCard(1, 'kill-process');

      expect(form.getFormData().responseActions).toEqual([
        osquery('A'),
        {
          actionTypeId: '.endpoint',
          params: { command: 'kill-process', config: expect.anything() },
        },
      ]);
    });
  });

  describe('permissions of the surviving card', () => {
    beforeEach(() => {
      (useUserPrivileges as jest.Mock).mockImplementation(() =>
        getUserPrivilegesMockDefaultValue({
          endpointPrivileges: getEndpointPrivilegesInitialStateMock({
            canIsolateHost: false,
            canKillProcess: true,
          }),
        })
      );
    });

    afterEach(() => {
      (useUserPrivileges as jest.Mock).mockImplementation(getUserPrivilegesMockDefaultValue);
    });

    it('never enables the delete button of a restricted card when a permitted card above it is removed', async () => {
      renderCards();
      await addDefendCard(0, 'kill-process');
      await addDefendCard(1, 'isolate');
      expect(screen.getAllByTestId('remove-response-action')[1]).toBeDisabled();

      // Records every time the button goes from disabled to enabled, even if it is reverted in the
      // same act. A removed `disabled` attribute has an old value, a newly set one does not.
      let enabledCommits = 0;
      const record = (records: MutationRecord[]) =>
        records.forEach(({ target, oldValue }) => {
          const isDeleteButton =
            (target as HTMLElement).dataset.testSubj === 'remove-response-action';
          if (isDeleteButton && oldValue !== null) {
            enabledCommits++;
          }
        });
      const observer = new MutationObserver(record);
      observer.observe(document.body, {
        subtree: true,
        attributes: true,
        attributeOldValue: true,
        attributeFilter: ['disabled'],
      });

      try {
        await removeCard(0);
        // disconnect() drops records that were not delivered yet
        record(observer.takeRecords());
      } finally {
        observer.disconnect();
      }

      expect(screen.getByTestId('remove-response-action')).toBeDisabled();
      expect(screen.getByTestId('commandTypeField')).toBeDisabled();
      expect(enabledCommits).toBe(0);
    });
  });
});
