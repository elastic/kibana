/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { mockPersistedLogFactory } from '@kbn/kql/public/components/query_string_input/query_string_input.test.mocks';

jest.mock('@kbn/esql/public/kibana_services', () => ({
  useKibanaServices: jest.fn(() => ({})),
  untilPluginStartServicesReady: jest.fn(() => new Promise(() => {})),
}));

// The ES|QL editor never finishes loading here: it is replaced to read the props it receives.
let mockEsqlEditorProps: { showNoTimeFieldWarning?: boolean } | undefined;
jest.mock('@kbn/esql/public', () => ({
  ...jest.requireActual('@kbn/esql/public'),
  ESQLLangEditor: (props: { showNoTimeFieldWarning?: boolean }) => {
    mockEsqlEditorProps = props;
    return null;
  },
}));

jest.mock('@kbn/date-range-picker-presets', () => ({
  useDateRangePickerPresets: jest.fn(() => ({
    presets: [],
    onPresetSave: undefined,
    onPresetDelete: undefined,
  })),
}));

import React from 'react';
import { BehaviorSubject, Subject } from 'rxjs';
import moment from 'moment-timezone';
import { render, screen, waitFor, within, act, fireEvent } from '@testing-library/react';
import { EMPTY, of } from 'rxjs';

import { QueryBarTopRow, SharingMetaFields } from './query_bar_top_row';
import { coreMock } from '@kbn/core/public/mocks';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { I18nProvider } from '@kbn/i18n-react';
import { stubIndexPattern } from '@kbn/data-plugin/public/stubs';
import { kqlPluginMock } from '@kbn/kql/public/mocks';
import type { Filter } from '@kbn/es-query';
import { UI_SETTINGS } from '@kbn/data-plugin/common';
import { unifiedSearchPluginMock } from '../mocks';
import { EuiThemeProvider } from '@elastic/eui';
import type { IUnifiedSearchPluginServices } from '../types';
import userEvent from '@testing-library/user-event';
import { getSessionServiceMock } from '@kbn/data-plugin/public/search/session/mocks';
import { SearchSessionState } from '@kbn/data-plugin/public';
import { useDateRangePickerPresets } from '@kbn/date-range-picker-presets';
import { DATE_RANGE_PICKER_FEATURE_FLAG } from '@kbn/date-range-picker';
import { QuerySubmitTrigger } from '../search_bar/query_submit_metadata';
import { licensingMock } from '@kbn/licensing-plugin/public/mocks';

const mockUseDateRangePickerPresets = useDateRangePickerPresets as jest.Mock;

const startMock = coreMock.createStart();
startMock.chrome.getActiveSolutionNavId$.mockReturnValue(new BehaviorSubject('oblt'));

const mockTimeHistory = {
  add: () => jest.fn(),
  get: () => {
    return [];
  },
  get$: () => EMPTY,
};

let useNewDateRangePickerFlag = true;
let usePresetPersistenceFlag = true;

startMock.uiSettings.get.mockImplementation((key: string) => {
  switch (key) {
    case UI_SETTINGS.TIMEPICKER_QUICK_RANGES:
      return [
        {
          from: 'now/d',
          to: 'now/d',
          display: 'Today',
        },
      ];
    case 'dateFormat':
      return 'MMM D, YYYY @ HH:mm:ss.SSS';
    case 'dateFormat:tz':
      return 'UTC';
    case 'dateFormat:dow':
      return 'Sunday';
    case UI_SETTINGS.HISTORY_LIMIT:
      return 10;
    case UI_SETTINGS.TIMEPICKER_TIME_DEFAULTS:
      return {
        from: 'now-15m',
        to: 'now',
      };
    default:
      throw new Error(`Unexpected config key: ${key}`);
  }
});

startMock.featureFlags.getBooleanValue$.mockImplementation((key: string, fallback: boolean) => {
  if (key === DATE_RANGE_PICKER_FEATURE_FLAG) {
    return of(useNewDateRangePickerFlag);
  }
  if (key === 'unifiedSearch.dateRangePickerPresetsPersistenceEnabled') {
    return of(usePresetPersistenceFlag);
  }
  return of(fallback);
});

const noop = () => {
  return;
};

const kqlQuery = {
  query: 'response:200',
  language: 'kuery',
};

const esqlQuery = {
  esql: 'FROM test',
};

const createMockWebStorage = () => ({
  clear: jest.fn(),
  getItem: jest.fn(),
  key: jest.fn(),
  removeItem: jest.fn(),
  setItem: jest.fn(),
  length: 0,
});

const createMockStorage = () => ({
  storage: createMockWebStorage(),
  get: jest.fn(),
  set: jest.fn(),
  remove: jest.fn(),
  clear: jest.fn(),
});

function wrapQueryBarTopRowInContext(
  testProps: any,
  { servicesOverride }: { servicesOverride?: Partial<IUnifiedSearchPluginServices> } = {}
) {
  const defaultOptions = {
    screenTitle: 'Another Screen',
    onSubmit: noop,
    onChange: noop,
    intl: null as any,
  };

  const services = {
    ...startMock,
    core: startMock,
    unifiedSearch: unifiedSearchPluginMock.createStartContract(),
    kql: kqlPluginMock.createStartContract(),
    data: dataPluginMock.createStartContract(),
    appName: 'discover',
    storage: createMockStorage(),
    ...servicesOverride,
  };

  return (
    <EuiThemeProvider>
      <I18nProvider>
        <KibanaContextProvider services={services}>
          <QueryBarTopRow {...defaultOptions} {...testProps} />
        </KibanaContextProvider>
      </I18nProvider>
    </EuiThemeProvider>
  );
}

describe('QueryBarTopRowTopRow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useNewDateRangePickerFlag = true;
    usePresetPersistenceFlag = true;
  });

  describe.each([
    {
      value: false,
      description: 'disabled',
      submitId: 'querySubmitButton',
      cancelId: 'queryCancelButton',
    },
    {
      value: true,
      description: 'enabled',
      submitId: 'querySubmitButton',
      cancelId: 'queryCancelButton',
    },
  ])('when background search is $description', ({ value, submitId, cancelId }) => {
    describe('when it is NOT loading', () => {
      it('should render the submit button', async () => {
        const { getByTestId } = render(
          wrapQueryBarTopRowInContext({
            query: kqlQuery,
            screenTitle: 'Another Screen',
            isDirty: false,
            indexPatterns: [stubIndexPattern],
            timeHistory: mockTimeHistory,
            useBackgroundSearchButton: value,
          })
        );

        await waitFor(() => {
          expect(getByTestId('dataSharedTimefilterDuration')).toBeInTheDocument();
          expect(within(getByTestId(submitId)).getByText('Refresh')).toBeVisible();
        });
      });
    });

    describe('when it is loading', () => {
      it('should render the cancel button', async () => {
        const { getByTestId } = render(
          wrapQueryBarTopRowInContext({
            query: kqlQuery,
            screenTitle: 'Another Screen',
            isDirty: false,
            indexPatterns: [stubIndexPattern],
            timeHistory: mockTimeHistory,
            isLoading: true,
            onCancel: jest.fn(),
            submitButtonStyle: 'withText',
            useBackgroundSearchButton: value,
          })
        );

        await waitFor(() => {
          expect(getByTestId('dataSharedTimefilterDuration')).toBeInTheDocument();
          expect(within(getByTestId(cancelId)).getByText('Cancel')).toBeVisible();
        });
      });
    });

    it.each([
      { isDirty: false, ariaLabel: /^Updated 2\d seconds ago\. Refresh/, cachedIcon: true },
      { isDirty: true, ariaLabel: /^Needs updating$/, cachedIcon: false },
    ])(
      'should render the cached results state when isDirty is $isDirty',
      async ({ isDirty, ariaLabel, cachedIcon }) => {
        const { getByTestId } = render(
          wrapQueryBarTopRowInContext({
            query: kqlQuery,
            screenTitle: 'Another Screen',
            isDirty,
            indexPatterns: [stubIndexPattern],
            timeHistory: mockTimeHistory,
            useBackgroundSearchButton: value,
            cachedResultsLoadedAt: new Date(Date.now() - 20 * 1000).toISOString(),
          })
        );

        await waitFor(() => {
          const submitButton = getByTestId(submitId);
          expect(submitButton.getAttribute('aria-label')).toMatch(ariaLabel);
          expect(Boolean(submitButton.querySelector('[data-euiicon-type="clockCounter"]'))).toBe(
            cachedIcon
          );
        });
      }
    );
  });

  it('does not disable submit, date picker, or fast mode just because the ES|QL query is empty', async () => {
    const licensing = licensingMock.createStart();
    licensing.getLicense.mockResolvedValue(licensingMock.createLicenseMock());

    render(
      wrapQueryBarTopRowInContext(
        {
          query: { esql: '' },
          screenTitle: 'ES|QL Screen',
          isDirty: false,
          indexPatterns: [stubIndexPattern],
          timeHistory: mockTimeHistory,
          dateRangeFrom: 'now-15m',
          dateRangeTo: 'now',
          esqlApproximation: {
            isApproximate: false,
            onChange: jest.fn(),
          },
        },
        { servicesOverride: { licensing } }
      )
    );

    await waitFor(() => {
      expect(screen.getByTestId('querySubmitButton')).toBeEnabled();
      expect(screen.getByTestId('dateRangePickerControlButton')).toBeEnabled();
      expect(screen.getByTestId('dateRangePickerPreviousButton')).toBeEnabled();
      expect(screen.getByTestId('dateRangePickerNextButton')).toBeEnabled();
      expect(screen.getByTestId('esqlApproximationToggleButton')).toBeEnabled();
    });
  });

  it('disables submit, date picker, and fast mode when the consumer opts in', async () => {
    const licensing = licensingMock.createStart();
    licensing.getLicense.mockResolvedValue(licensingMock.createLicenseMock());
    const disabledReason = 'Enter an ES|QL query to enable this.';

    render(
      wrapQueryBarTopRowInContext(
        {
          query: { esql: '' },
          screenTitle: 'ES|QL Screen',
          isDirty: false,
          indexPatterns: [stubIndexPattern],
          timeHistory: mockTimeHistory,
          dateRangeFrom: 'now-15m',
          dateRangeTo: 'now',
          disableSubmitAction: true,
          showDatePicker: { disabled: true, disabledReason },
          esqlApproximation: {
            isApproximate: false,
            onChange: jest.fn(),
            disabledReason,
          },
        },
        { servicesOverride: { licensing } }
      )
    );

    await waitFor(() => {
      expect(screen.getByTestId('querySubmitButton')).toBeDisabled();
      expect(screen.getByTestId('dateRangePickerControlButton')).toBeDisabled();
      expect(screen.getByTestId('esqlApproximationToggleButton')).toBeDisabled();
    });
  });

  it('forwards visor KQL submit with the quick search trigger', async () => {
    const onSubmit = jest.fn();
    const kql = kqlPluginMock.createStartContract();
    (kql.autocomplete.hasQuerySuggestions as jest.Mock).mockReturnValue(true);

    render(
      wrapQueryBarTopRowInContext(
        {
          query: { esql: 'FROM test_index' },
          screenTitle: 'ES|QL Screen',
          isDirty: false,
          indexPatterns: [stubIndexPattern],
          timeHistory: mockTimeHistory,
          dateRangeFrom: 'now-15m',
          dateRangeTo: 'now',
          onSubmit,
          onTextLangQueryChange: jest.fn(),
        },
        { servicesOverride: { kql } }
      )
    );

    await waitFor(() => expect(kql.QueryStringInput).toHaveBeenCalled());

    const { onSubmit: visorKqlSubmit } = (kql.QueryStringInput as jest.Mock).mock.calls.at(-1)[0];
    act(() => visorKqlSubmit({ query: 'hostname:web-01', language: 'kuery' }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        query: { esql: 'FROM test_index | WHERE KQL("""hostname:web-01""")' },
      }),
      QuerySubmitTrigger.QUICK_SEARCH
    );
  });

  describe('when background search is enabled', () => {
    describe('when it is NOT loading', () => {
      const data = dataPluginMock.createStartContract();
      const session = getSessionServiceMock({
        state$: new BehaviorSubject(SearchSessionState.Completed).asObservable(),
      });
      data.search.session = session;

      describe('when the user clicks the main button', () => {
        it('should call the submit callback', async () => {
          // Given
          const user = userEvent.setup();
          const onSubmit = jest.fn();

          // When
          const { getByTestId } = render(
            wrapQueryBarTopRowInContext(
              {
                query: kqlQuery,
                screenTitle: 'Another Screen',
                isDirty: false,
                indexPatterns: [stubIndexPattern],
                timeHistory: mockTimeHistory,
                onSubmit,
                useBackgroundSearchButton: true,
              },
              { servicesOverride: { data } }
            )
          );
          await user.click(getByTestId('querySubmitButton'));

          // Then
          expect(onSubmit).toHaveBeenCalled();
        });
      });

      it('the secondary button should be disabled', async () => {
        // When
        const { getByTestId } = render(
          wrapQueryBarTopRowInContext(
            {
              query: kqlQuery,
              screenTitle: 'Another Screen',
              isDirty: false,
              indexPatterns: [stubIndexPattern],
              timeHistory: mockTimeHistory,
              useBackgroundSearchButton: true,
            },
            { servicesOverride: { data } }
          )
        );

        // Then
        await waitFor(() => {
          expect(getByTestId('dataSharedTimefilterDuration')).toBeInTheDocument();
          expect(getByTestId('querySubmitButton-secondary-button')).toBeDisabled();
        });
      });
    });

    describe('when it is loading', () => {
      const isLoading = true;

      const data = dataPluginMock.createStartContract();
      const loadingSession = getSessionServiceMock({
        state$: new BehaviorSubject(SearchSessionState.Loading).asObservable(),
      });
      data.search.session = loadingSession;

      describe('when the user clicks the main button', () => {
        it('should call the cancel callback', async () => {
          // Given
          const user = userEvent.setup();
          const onCancel = jest.fn();

          // When
          const { getByTestId } = render(
            wrapQueryBarTopRowInContext(
              {
                query: kqlQuery,
                screenTitle: 'Another Screen',
                isDirty: false,
                indexPatterns: [stubIndexPattern],
                timeHistory: mockTimeHistory,
                isLoading,
                onCancel,
                useBackgroundSearchButton: true,
              },
              { servicesOverride: { data } }
            )
          );
          await user.click(getByTestId('queryCancelButton'));

          // Then
          expect(onCancel).toHaveBeenCalled();
        });
      });

      describe('when the user clicks the secondary button', () => {
        it('should call the send to background callback', async () => {
          // Given
          const user = userEvent.setup();
          const onSendToBackground = jest.fn();

          // When
          const { getByTestId } = render(
            wrapQueryBarTopRowInContext(
              {
                query: kqlQuery,
                screenTitle: 'Another Screen',
                isDirty: false,
                indexPatterns: [stubIndexPattern],
                timeHistory: mockTimeHistory,
                isLoading,
                onCancel: jest.fn(),
                onSendToBackground,
                useBackgroundSearchButton: true,
              },
              { servicesOverride: { data } }
            )
          );

          const button = getByTestId('queryCancelButton-secondary-button');
          await waitFor(() => expect(button).toBeEnabled(), { timeout: 1000 });
          await user.click(button);

          // Then
          expect(onSendToBackground).toHaveBeenCalled();
        });
      });
    });

    describe('secondary button enabled state after rapid state transitions', () => {
      beforeEach(() => {
        jest.useFakeTimers();
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      it('should not re-enable the button when Loading transitions to Completed before the 500ms delay fires', () => {
        // Regression test: mergeMap allowed a stale delayed Loading emission to fire after
        // Completed, briefly re-enabling the secondary button. switchMap cancels the delayed
        // emission when a new state arrives, preventing the stale re-enable.
        const stateSubject = new Subject<SearchSessionState>();
        const data = dataPluginMock.createStartContract();
        data.search.session = getSessionServiceMock({
          state$: stateSubject.asObservable(),
        });

        const { getByTestId } = render(
          wrapQueryBarTopRowInContext(
            {
              query: kqlQuery,
              screenTitle: 'Test Screen',
              isDirty: false,
              indexPatterns: [stubIndexPattern],
              timeHistory: mockTimeHistory,
              isLoading: true,
              onCancel: jest.fn(),
              useBackgroundSearchButton: true,
            },
            { servicesOverride: { data } }
          )
        );

        const button = getByTestId('queryCancelButton-secondary-button');

        // Rapidly emit Loading then Completed — simulates a fast search completing in < 500ms.
        // Advance past the 500ms delay: with mergeMap the stale Loading would fire here;
        // with switchMap it is cancelled by the Completed emission and never fires.
        act(() => {
          stateSubject.next(SearchSessionState.Loading);
          stateSubject.next(SearchSessionState.Completed);
          jest.advanceTimersByTime(600);
        });

        // The button must stay disabled — Completed cancelled any in-flight Loading delay.
        expect(button).toBeDisabled();
      });

      it('should enable the button after 500ms when the search remains Loading', () => {
        const stateSubject = new Subject<SearchSessionState>();
        const data = dataPluginMock.createStartContract();
        data.search.session = getSessionServiceMock({
          state$: stateSubject.asObservable(),
        });

        const { getByTestId } = render(
          wrapQueryBarTopRowInContext(
            {
              query: kqlQuery,
              screenTitle: 'Test Screen',
              isDirty: false,
              indexPatterns: [stubIndexPattern],
              timeHistory: mockTimeHistory,
              isLoading: true,
              onCancel: jest.fn(),
              useBackgroundSearchButton: true,
            },
            { servicesOverride: { data } }
          )
        );

        const button = getByTestId('queryCancelButton-secondary-button');

        act(() => stateSubject.next(SearchSessionState.Loading));
        // Button should be disabled before the 500ms delay fires.
        expect(button).toBeDisabled();

        // Advance past the 500ms delay — button should now be enabled.
        act(() => jest.advanceTimersByTime(500));
        expect(button).toBeEnabled();
      });
    });

    describe('when the app disables background search', () => {
      beforeEach(() => {
        jest.useFakeTimers();
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      const renderLoadingQueryBar = (onCancel?: () => void) => {
        const stateSubject = new Subject<SearchSessionState>();
        const data = dataPluginMock.createStartContract();
        data.search.session = getSessionServiceMock({ state$: stateSubject.asObservable() });
        jest.mocked(data.search.session.getSearchSessionIndicatorUiConfig).mockReturnValue({
          isDisabled: () => ({
            disabled: true,
            reasonText: 'Search storage is disabled by the app.',
          }),
        });

        const renderResult = render(
          wrapQueryBarTopRowInContext(
            {
              query: kqlQuery,
              showQueryInput: false,
              isDirty: false,
              indexPatterns: [stubIndexPattern],
              timeHistory: mockTimeHistory,
              isLoading: true,
              onCancel,
              useBackgroundSearchButton: true,
            },
            { servicesOverride: { data } }
          )
        );
        act(() => stateSubject.next(SearchSessionState.Loading));
        act(() => jest.advanceTimersByTime(500));

        return renderResult;
      };

      // With onCancel the query bar shows the cancel split button, without it the submit one.
      it.each([
        { button: 'queryCancelButton-secondary-button', onCancel: jest.fn() },
        { button: 'querySubmitButton-secondary-button', onCancel: undefined },
      ])('keeps $button disabled while a search is loading', ({ button, onCancel }) => {
        const { getByTestId } = renderLoadingQueryBar(onCancel);

        expect(getByTestId(button)).toBeDisabled();
      });
    });
  });

  it('Should create a unique PersistedLog based on the appName and query language', async () => {
    render(
      wrapQueryBarTopRowInContext({
        query: kqlQuery,
        screenTitle: 'Another Screen',
        indexPatterns: [stubIndexPattern],
        timeHistory: mockTimeHistory,
        disableAutoFocus: true,
        isDirty: false,
      })
    );

    await waitFor(() => {
      expect(mockPersistedLogFactory.mock.calls[0][0]).toBe('typeahead:discover-kuery');
    });
  });

  it('Should render update button as icon button', async () => {
    render(
      wrapQueryBarTopRowInContext({
        isDirty: false,
        screenTitle: 'Another Screen',
        showDatePicker: true,
        showSubmitButton: true,
        submitButtonStyle: 'iconOnly',
        dateRangeFrom: 'now-7d',
        dateRangeTo: 'now',
        timeHistory: mockTimeHistory,
      })
    );

    await waitFor(() => {
      const submitButton = screen.getByTestId('querySubmitButton');
      expect(submitButton).toBeInTheDocument();
      // In icon-only mode, the button should not have visible text
      expect(submitButton.textContent).not.toContain('Update');
    });
  });

  it('Should render the timefilter duration container for sharing', async () => {
    render(
      wrapQueryBarTopRowInContext({
        isDirty: false,
        screenTitle: 'Another Screen',
        showDatePicker: true,
        dateRangeFrom: 'now-7d',
        dateRangeTo: 'now',
        timeHistory: mockTimeHistory,
      })
    );

    await waitFor(() => {
      expect(screen.getByTestId('dataSharedTimefilterDuration')).toBeInTheDocument();
      const durationElement = screen.getByTestId('dataSharedTimefilterDuration');
      expect(durationElement).toHaveAttribute('data-shared-timefilter-duration');
    });
  });

  it('Should render custom data view picker', async () => {
    const dataViewPickerOverride = <div data-test-subj="dataViewPickerOverride" />;
    const { getByTestId } = render(
      wrapQueryBarTopRowInContext({
        query: kqlQuery,
        screenTitle: 'Another Screen',
        isDirty: false,
        indexPatterns: [stubIndexPattern],
        timeHistory: mockTimeHistory,
        dataViewPickerOverride,
      })
    );

    await waitFor(() => {
      expect(getByTestId('dataViewPickerOverride')).toBeInTheDocument();
    });
  });

  describe('ask AI', () => {
    const getTestProps = (onSubmit: jest.Mock) => ({
      query: { query: '', language: 'kuery' },
      screenTitle: 'Another Screen',
      isDirty: false,
      indexPatterns: [stubIndexPattern],
      timeHistory: mockTimeHistory,
      askAi: {
        suggestedPrompts: ['prompt 1', 'prompt 2', 'prompt 3', 'prompt 4', 'prompt 5', 'prompt 6'],
        onSubmit,
      },
    });

    it('should submit a suggested prompt and wait for it to be handled', async () => {
      let resolveSubmit: () => void = () => {};
      const onSubmit = jest.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveSubmit = resolve;
          })
      );
      render(wrapQueryBarTopRowInContext(getTestProps(onSubmit)));

      await userEvent.click(await screen.findByTestId('unifiedSearchAskAiButton'));

      expect(screen.getByTestId('unifiedSearchAskAiInput')).toHaveFocus();
      expect(screen.getByTestId('unifiedSearchAskAiSend')).toBeDisabled();
      const prompts = await screen.findAllByTestId('unifiedSearchAskAiPrompt');
      expect(prompts).toHaveLength(5);

      await userEvent.click(prompts[1]);
      expect(screen.getByTestId('unifiedSearchAskAiInput')).toHaveValue('prompt 2');

      await userEvent.click(screen.getByTestId('unifiedSearchAskAiSend'));
      expect(onSubmit).toHaveBeenCalledWith('prompt 2', expect.any(AbortSignal));
      expect(screen.getByTestId('unifiedSearchAskAiInput')).toHaveAttribute('readonly');
      expect(screen.getByTestId('unifiedSearchAskAiSend')).toBeDisabled();

      await act(async () => resolveSubmit());
      expect(screen.getByTestId('unifiedSearchAskAiInput')).not.toHaveAttribute('readonly');
      expect(screen.getByTestId('unifiedSearchAskAiSend')).toBeEnabled();
    });

    it('should start the prompt from the text typed in the query input', async () => {
      const onSubmit = jest.fn();
      render(
        wrapQueryBarTopRowInContext({
          ...getTestProps(onSubmit),
          query: { query: 'errors in the last hour', language: 'kuery' },
        })
      );

      await userEvent.click(await screen.findByTestId('unifiedSearchAskAiButton'));
      expect(screen.getByTestId('unifiedSearchAskAiInput')).toHaveValue('errors in the last hour');
      expect(screen.queryByTestId('unifiedSearchAskAiPrompt')).not.toBeInTheDocument();

      await userEvent.keyboard('{enter}');
      expect(onSubmit).toHaveBeenCalledWith('errors in the last hour', expect.any(AbortSignal));
    });

    it('should submit on Enter and cancel the submission on close', async () => {
      const onSubmit = jest.fn(
        (_prompt: string, _signal: AbortSignal) => new Promise<void>(() => {})
      );
      render(wrapQueryBarTopRowInContext(getTestProps(onSubmit)));

      await userEvent.click(await screen.findByTestId('unifiedSearchAskAiButton'));
      await userEvent.type(screen.getByTestId('unifiedSearchAskAiInput'), '  my prompt {enter}');
      expect(onSubmit).toHaveBeenCalledWith('my prompt', expect.any(AbortSignal));

      await userEvent.click(screen.getByTestId('unifiedSearchAskAiClose'));
      expect(onSubmit.mock.calls[0][1].aborted).toBe(true);
      expect(screen.queryByTestId('unifiedSearchAskAiInput')).not.toBeInTheDocument();
      expect(screen.getByTestId('unifiedSearchAskAiButton')).toHaveFocus();
    });

    it('should not submit a prompt longer than the generation accepts', async () => {
      const onSubmit = jest.fn();
      render(wrapQueryBarTopRowInContext(getTestProps(onSubmit)));

      await userEvent.click(await screen.findByTestId('unifiedSearchAskAiButton'));
      fireEvent.change(screen.getByTestId('unifiedSearchAskAiInput'), {
        target: { value: 'a'.repeat(2001) },
      });
      fireEvent.keyDown(screen.getByTestId('unifiedSearchAskAiInput'), { key: 'Enter' });

      expect(screen.getByTestId('unifiedSearchAskAiInput')).toBeInvalid();
      expect(screen.getByTestId('unifiedSearchAskAiSend')).toHaveAttribute('aria-disabled', 'true');
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('should not submit on the Enter that confirms an input method editor candidate', async () => {
      const onSubmit = jest.fn();
      render(wrapQueryBarTopRowInContext(getTestProps(onSubmit)));

      await userEvent.click(await screen.findByTestId('unifiedSearchAskAiButton'));
      fireEvent.change(screen.getByTestId('unifiedSearchAskAiInput'), {
        target: { value: 'ログを表示' },
      });
      fireEvent.keyDown(screen.getByTestId('unifiedSearchAskAiInput'), {
        key: 'Enter',
        isComposing: true,
      });

      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('should close on Escape once the suggested prompts are hidden', async () => {
      render(wrapQueryBarTopRowInContext(getTestProps(jest.fn())));

      await userEvent.click(await screen.findByTestId('unifiedSearchAskAiButton'));
      await userEvent.keyboard('{Escape}');
      expect(screen.getByTestId('unifiedSearchAskAiInput')).toBeInTheDocument();

      await userEvent.keyboard('{Escape}');
      expect(screen.queryByTestId('unifiedSearchAskAiInput')).not.toBeInTheDocument();
      expect(screen.getByTestId('unifiedSearchAskAiButton')).toHaveFocus();
    });

    it('should navigate the suggested prompts with the arrow keys', async () => {
      render(wrapQueryBarTopRowInContext(getTestProps(jest.fn())));

      await userEvent.click(await screen.findByTestId('unifiedSearchAskAiButton'));
      const prompts = await screen.findAllByTestId('unifiedSearchAskAiPrompt');

      await userEvent.keyboard('{ArrowDown}{ArrowDown}');
      expect(prompts[1]).toHaveFocus();

      await userEvent.keyboard('{ArrowUp}{ArrowUp}');
      expect(screen.getByTestId('unifiedSearchAskAiInput')).toHaveFocus();

      await userEvent.keyboard('{ArrowDown}{Enter}');
      expect(screen.getByTestId('unifiedSearchAskAiInput')).toHaveValue('prompt 1');
      expect(screen.getByTestId('unifiedSearchAskAiInput')).toHaveFocus();
    });

    it('should leave Ask AI mode when switching to ES|QL', async () => {
      const testProps = getTestProps(jest.fn());
      const { rerender } = render(wrapQueryBarTopRowInContext(testProps));

      await userEvent.click(await screen.findByTestId('unifiedSearchAskAiButton'));
      rerender(wrapQueryBarTopRowInContext({ ...testProps, query: esqlQuery }));
      rerender(wrapQueryBarTopRowInContext(testProps));

      expect(await screen.findByTestId('unifiedSearchAskAiButton')).toBeInTheDocument();
      expect(screen.queryByTestId('unifiedSearchAskAiInput')).not.toBeInTheDocument();
    });

    it('should not render the Ask AI button when the query input is disabled', async () => {
      render(wrapQueryBarTopRowInContext({ ...getTestProps(jest.fn()), isDisabled: true }));

      expect(await screen.findByTestId('queryInput')).toBeInTheDocument();
      expect(screen.queryByTestId('unifiedSearchAskAiButton')).not.toBeInTheDocument();
    });
  });

  it('Should render cancel button when loading', async () => {
    render(
      wrapQueryBarTopRowInContext({
        isLoading: true,
        onCancel: () => {},
        isDirty: false,
        screenTitle: 'Another Screen',
        showDatePicker: true,
        showSubmitButton: true,
        dateRangeFrom: 'now-7d',
        dateRangeTo: 'now',
        timeHistory: mockTimeHistory,
      })
    );

    await waitFor(() => {
      expect(screen.getByTestId('dataSharedTimefilterDuration')).toBeInTheDocument();
      expect(screen.getByTestId('queryCancelButton')).toBeInTheDocument();
    });
  });

  it('Should NOT render cancel button when not loading', async () => {
    render(
      wrapQueryBarTopRowInContext({
        isLoading: false,
        onCancel: () => {},
        isDirty: false,
        screenTitle: 'Another Screen',
        showDatePicker: true,
        showSubmitButton: true,
        dateRangeFrom: 'now-7d',
        dateRangeTo: 'now',
        timeHistory: mockTimeHistory,
      })
    );

    await waitFor(() => {
      expect(screen.getByTestId('dataSharedTimefilterDuration')).toBeInTheDocument();
      expect(screen.queryByTestId('queryCancelButton')).not.toBeInTheDocument();
    });
  });

  describe('filter bar toggle button', () => {
    const filtersMock = [{ meta: {} }] as Filter[];

    it('should render when showAddFilter is true and filters has at least one entry', async () => {
      render(
        wrapQueryBarTopRowInContext({
          isDirty: false,
          showAddFilter: true,
          filters: filtersMock,
          indexPatterns: [stubIndexPattern],
          timeHistory: mockTimeHistory,
        })
      );

      await waitFor(() => {
        expect(screen.getByTestId('filterBarToggleButton')).toBeInTheDocument();
      });
    });

    it('should not render when filters is empty', async () => {
      render(
        wrapQueryBarTopRowInContext({
          isDirty: false,
          showAddFilter: true,
          filters: [],
          indexPatterns: [stubIndexPattern],
          timeHistory: mockTimeHistory,
        })
      );

      await waitFor(() => {
        expect(screen.queryByTestId('filterBarToggleButton')).not.toBeInTheDocument();
      });
    });
  });

  describe('draft', () => {
    it('should call onDraftChange when in dirty state', async () => {
      const onDraftChange = jest.fn();
      const state = {
        query: kqlQuery,
        dateRangeFrom: 'now-7d',
        dateRangeTo: 'now',
      };
      const { getByText } = render(
        wrapQueryBarTopRowInContext({
          isDirty: true,
          onDraftChange,
          ...state,
        })
      );

      await waitFor(() => {
        expect(getByText(kqlQuery.query)).toBeInTheDocument();
        expect(onDraftChange).toHaveBeenCalledWith(state);
      });
    });

    it('should call onDraftChange when in dirty state and no date picker', async () => {
      const onDraftChange = jest.fn();
      const state = {
        query: kqlQuery,
        dateRangeFrom: 'now-7d',
        dateRangeTo: 'now',
      };
      const { getByText } = render(
        wrapQueryBarTopRowInContext({
          isDirty: true,
          showDatePicker: false,
          onDraftChange,
          ...state,
        })
      );

      await waitFor(() => {
        expect(getByText(kqlQuery.query)).toBeInTheDocument();
        expect(onDraftChange).toHaveBeenCalledWith({
          query: state.query,
          dateRangeFrom: undefined,
          dateRangeTo: undefined,
        });
      });
    });

    it('should call onDraftChange with empty draft when in normal state', async () => {
      const onDraftChange = jest.fn();
      const state = {
        query: kqlQuery,
        dateRangeFrom: 'now-7d',
        dateRangeTo: 'now',
      };
      const { getByText } = render(
        wrapQueryBarTopRowInContext({
          isDirty: false,
          onDraftChange,
          ...state,
        })
      );

      await waitFor(() => {
        expect(getByText(kqlQuery.query)).toBeInTheDocument();
        expect(onDraftChange).toHaveBeenCalledWith(undefined);
      });
    });

    it('should call onDraftChange only once even if unmounted', async () => {
      const onDraftChange = jest.fn();
      const state = {
        query: kqlQuery,
        dateRangeFrom: 'now-7d',
        dateRangeTo: 'now',
      };
      const { unmount } = render(
        wrapQueryBarTopRowInContext({
          isDirty: false,
          onDraftChange,
          ...state,
        })
      );

      unmount();

      expect(onDraftChange).toHaveBeenCalledTimes(1);
    });
  });

  describe.each([
    {
      pickerMode: 'DateRangePicker',
      useNewPicker: true,
      pickerButtonTestSubj: 'dateRangePickerControlButton',
    },
    {
      pickerMode: 'legacy EuiSuperDatePicker',
      useNewPicker: false,
      pickerButtonTestSubj: 'superDatePickerShowDatesButton',
    },
  ])('with $pickerMode', ({ useNewPicker, pickerButtonTestSubj }) => {
    beforeEach(() => {
      useNewDateRangePickerFlag = useNewPicker;
    });

    const wrapWithPicker = (props: any, opts?: any) =>
      wrapQueryBarTopRowInContext({ enableDateRangePicker: useNewPicker, ...props }, opts);

    it('Should render query and time picker', async () => {
      const { getByText, getByTestId } = render(
        wrapWithPicker({
          query: kqlQuery,
          screenTitle: 'Another Screen',
          isDirty: false,
          indexPatterns: [stubIndexPattern],
          timeHistory: mockTimeHistory,
        })
      );

      await waitFor(() => {
        expect(getByText(kqlQuery.query)).toBeInTheDocument();
        expect(getByTestId(pickerButtonTestSubj)).toBeInTheDocument();
      });
    });

    it('Should render only timepicker when no options provided', async () => {
      const { container } = render(
        wrapWithPicker({
          isDirty: false,
          timeHistory: mockTimeHistory,
        })
      );

      await waitFor(() => {
        expect(screen.getByTestId(pickerButtonTestSubj)).toBeInTheDocument();
        expect(
          container.querySelector('input[placeholder*="search"], textarea')
        ).not.toBeInTheDocument();
      });
    });

    it('Should not show timepicker when asked', async () => {
      const { container } = render(
        wrapWithPicker({
          showDatePicker: false,
          timeHistory: mockTimeHistory,
          isDirty: false,
        })
      );

      await waitFor(() => {
        expect(screen.getByTestId('dataSharedTimefilterDuration')).toBeInTheDocument();
        expect(screen.queryByTestId(pickerButtonTestSubj)).not.toBeInTheDocument();
        expect(
          container.querySelector('input[placeholder*="search"], textarea')
        ).not.toBeInTheDocument();
      });
    });

    it('Should render timepicker with options', async () => {
      const { container } = render(
        wrapWithPicker({
          isDirty: false,
          screenTitle: 'Another Screen',
          showDatePicker: true,
          dateRangeFrom: 'now-7d',
          dateRangeTo: 'now',
          timeHistory: mockTimeHistory,
        })
      );

      await waitFor(() => {
        expect(screen.getByTestId(pickerButtonTestSubj)).toBeInTheDocument();
        expect(
          container.querySelector('input[placeholder*="search"], textarea')
        ).not.toBeInTheDocument();
      });
    });

    it('Should render timepicker without the submit button if showSubmitButton is false', async () => {
      render(
        wrapWithPicker({
          isDirty: false,
          screenTitle: 'Another Screen',
          showDatePicker: true,
          showSubmitButton: false,
          dateRangeFrom: 'now-7d',
          dateRangeTo: 'now',
          timeHistory: mockTimeHistory,
        })
      );

      await waitFor(() => {
        expect(screen.getByTestId('dataSharedTimefilterDuration')).toBeInTheDocument();
        expect(screen.getByTestId(pickerButtonTestSubj)).toBeInTheDocument();
        expect(screen.queryByTestId('querySubmitButton')).not.toBeInTheDocument();
      });

      if (useNewPicker) {
        expect(screen.getByTestId('dateRangePickerTimeWindowButtons')).toBeInTheDocument();
      }
    });

    it('Should hide time window buttons when showTimeWindowButtons is false', async () => {
      render(
        wrapWithPicker({
          isDirty: false,
          screenTitle: 'Another Screen',
          showDatePicker: true,
          showSubmitButton: false,
          showTimeWindowButtons: false,
          dateRangeFrom: 'now-7d',
          dateRangeTo: 'now',
          timeHistory: mockTimeHistory,
        })
      );

      await waitFor(() => {
        expect(screen.getByTestId(pickerButtonTestSubj)).toBeInTheDocument();
      });

      expect(screen.queryByTestId('dateRangePickerTimeWindowButtons')).not.toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Time window actions' })).not.toBeInTheDocument();
    });

    it('Should render only query input bar', async () => {
      render(
        wrapWithPicker({
          query: kqlQuery,
          indexPatterns: [stubIndexPattern],
          isDirty: false,
          screenTitle: 'Another Screen',
          showDatePicker: false,
          dateRangeFrom: 'now-7d',
          dateRangeTo: 'now',
          timeHistory: mockTimeHistory,
        })
      );

      await waitFor(() => {
        expect(screen.getByText(kqlQuery.query)).toBeInTheDocument();
        expect(screen.queryByTestId(pickerButtonTestSubj)).not.toBeInTheDocument();
      });
    });

    it('Should NOT render query input bar if disabled', async () => {
      const { container } = render(
        wrapWithPicker({
          query: kqlQuery,
          isDirty: false,
          screenTitle: 'Another Screen',
          indexPatterns: [stubIndexPattern],
          showQueryInput: false,
          showDatePicker: false,
          timeHistory: mockTimeHistory,
        })
      );

      await waitFor(() => {
        expect(screen.getByTestId('dataSharedTimefilterDuration')).toBeInTheDocument();
        expect(screen.queryByTestId(pickerButtonTestSubj)).not.toBeInTheDocument();
        expect(
          container.querySelector('input[placeholder*="search"], textarea')
        ).not.toBeInTheDocument();
      });
    });

    it('Should NOT render query input bar if missing options', async () => {
      const { container } = render(
        wrapWithPicker({
          isDirty: false,
          screenTitle: 'Another Screen',
          showDatePicker: false,
          timeHistory: mockTimeHistory,
        })
      );

      await waitFor(() => {
        expect(screen.getByTestId('dataSharedTimefilterDuration')).toBeInTheDocument();
        expect(screen.queryByTestId(pickerButtonTestSubj)).not.toBeInTheDocument();
        expect(
          container.querySelector('input[placeholder*="search"], textarea')
        ).not.toBeInTheDocument();
      });
    });

    it('Should NOT render query input bar if on text based languages mode', async () => {
      const { container } = render(
        wrapWithPicker({
          query: esqlQuery,
          isDirty: false,
          screenTitle: 'SQL Screen',
          timeHistory: mockTimeHistory,
          indexPatterns: [stubIndexPattern],
          showDatePicker: true,
          dateRangeFrom: 'now-7d',
          dateRangeTo: 'now',
        })
      );

      await waitFor(() => {
        expect(within(screen.getByTestId('querySubmitButton')).getByText('Search')).toBeVisible();
        expect(screen.getByTestId(pickerButtonTestSubj)).toBeInTheDocument();
        expect(
          container.querySelector('input[placeholder*="search"], textarea')
        ).not.toBeInTheDocument();
      });
    });

    it('Should render disabled date picker if on text based languages mode and no timeFieldName', async () => {
      const dataView = {
        ...stubIndexPattern,
        timeFieldName: undefined,
        isPersisted: () => false,
      };
      const { container } = render(
        wrapWithPicker({
          query: esqlQuery,
          isDirty: false,
          screenTitle: 'SQL Screen',
          timeHistory: mockTimeHistory,
          indexPatterns: [dataView],
          showDatePicker: true,
          dateRangeFrom: 'now-7d',
          dateRangeTo: 'now',
        })
      );

      await waitFor(() => {
        expect(within(screen.getByTestId('querySubmitButton')).getByText('Search')).toBeVisible();
        if (useNewPicker) {
          const button = screen.getByTestId('dateRangePickerControlButton');
          expect(button).toBeDisabled();
        } else {
          expect(screen.getByTestId('kbnQueryBar-datePicker-disabled')).toBeInTheDocument();
        }
        expect(
          container.querySelector('input[placeholder*="search"], textarea')
        ).not.toBeInTheDocument();
      });
    });

    describe('no time field warning in the ES|QL editor', () => {
      const renderEsql = (
        dataViewProps: { title?: string; timeFieldName?: string },
        props: Record<string, unknown> = {}
      ) => {
        mockEsqlEditorProps = undefined;
        const dataView = {
          ...stubIndexPattern,
          title: 'test',
          timeFieldName: undefined,
          isPersisted: () => false,
          ...dataViewProps,
        };
        render(
          wrapWithPicker({
            query: esqlQuery,
            isDirty: false,
            screenTitle: 'ES|QL Screen',
            timeHistory: mockTimeHistory,
            indexPatterns: [dataView],
            showDatePicker: true,
            dateRangeFrom: 'now-7d',
            dateRangeTo: 'now',
            ...props,
          })
        );
      };

      it('is requested when the data view of the query has a source and no time field', async () => {
        renderEsql({});

        await waitFor(() => expect(mockEsqlEditorProps?.showNoTimeFieldWarning).toBe(true));
      });

      it('is not requested when the data view has a time field', async () => {
        renderEsql({ timeFieldName: '@timestamp' });

        await waitFor(() => expect(mockEsqlEditorProps).toBeDefined());
        expect(mockEsqlEditorProps?.showNoTimeFieldWarning).toBe(false);
      });

      it('is not requested when the query has no source, e.g. ROW', async () => {
        renderEsql({ title: '' }, { query: { esql: 'ROW a = 1' } });

        await waitFor(() => expect(mockEsqlEditorProps).toBeDefined());
        expect(mockEsqlEditorProps?.showNoTimeFieldWarning).toBe(false);
      });

      it('is not requested when the query is empty, even if the data view was kept from another query', async () => {
        renderEsql({ title: 'previous-source' }, { query: { esql: '' } });

        await waitFor(() => expect(mockEsqlEditorProps).toBeDefined());
        expect(mockEsqlEditorProps?.showNoTimeFieldWarning).toBe(false);
      });

      it('is not requested when the data view is the one of another source', async () => {
        renderEsql({ title: 'previous-source' });

        await waitFor(() => expect(mockEsqlEditorProps).toBeDefined());
        expect(mockEsqlEditorProps?.showNoTimeFieldWarning).toBe(false);
      });

      it('is not requested while the query is dirty', async () => {
        renderEsql({}, { isDirty: true });

        await waitFor(() => expect(mockEsqlEditorProps).toBeDefined());
        expect(mockEsqlEditorProps?.showNoTimeFieldWarning).toBe(false);
      });

      it('is not requested when there is no date picker', async () => {
        renderEsql({}, { showDatePicker: false });

        await waitFor(() => expect(mockEsqlEditorProps).toBeDefined());
        expect(mockEsqlEditorProps?.showNoTimeFieldWarning).toBe(false);
      });
    });

    it('Should keep the date picker enabled when the ES|QL query is empty', async () => {
      render(
        wrapWithPicker({
          query: { esql: '' },
          isDirty: false,
          screenTitle: 'ES|QL Screen',
          timeHistory: mockTimeHistory,
          indexPatterns: [stubIndexPattern],
          showDatePicker: true,
          dateRangeFrom: 'now-15m',
          dateRangeTo: 'now',
        })
      );

      await waitFor(() => {
        if (useNewPicker) {
          expect(screen.getByTestId('dateRangePickerControlButton')).toBeEnabled();
          expect(screen.getByTestId('dateRangePickerPreviousButton')).toBeEnabled();
          expect(screen.getByTestId('dateRangePickerNextButton')).toBeEnabled();
        } else {
          expect(screen.getByTestId(pickerButtonTestSubj)).toBeEnabled();
        }
      });
    });

    it('Should disable the date picker when showDatePicker.disabled is set', async () => {
      render(
        wrapWithPicker({
          query: { esql: '' },
          isDirty: false,
          screenTitle: 'ES|QL Screen',
          timeHistory: mockTimeHistory,
          indexPatterns: [stubIndexPattern],
          showDatePicker: {
            disabled: true,
            disabledReason: 'Enter an ES|QL query to enable this.',
          },
          dateRangeFrom: 'now-15m',
          dateRangeTo: 'now',
        })
      );

      await waitFor(() => {
        if (useNewPicker) {
          expect(screen.getByTestId('dateRangePickerControlButton')).toBeDisabled();
        } else {
          expect(screen.getByTestId('kbnQueryBar-datePicker-disabled')).toBeInTheDocument();
        }
      });
    });

    it('Should keep the ES|QL date picker enabled when timeFieldName is set even if showDatePicker.disabled is true', async () => {
      render(
        wrapWithPicker({
          query: esqlQuery,
          isDirty: false,
          screenTitle: 'ES|QL Screen',
          timeHistory: mockTimeHistory,
          indexPatterns: [stubIndexPattern],
          showDatePicker: { disabled: true },
          dateRangeFrom: 'now-15m',
          dateRangeTo: 'now',
        })
      );

      await waitFor(() => {
        if (useNewPicker) {
          expect(screen.getByTestId('dateRangePickerControlButton')).toBeEnabled();
        } else {
          expect(screen.getByTestId(pickerButtonTestSubj)).toBeEnabled();
        }
        expect(screen.queryByTestId('kbnQueryBar-datePicker-disabled')).not.toBeInTheDocument();
      });
    });

    it('Should render disabled date picker for KQL when showDatePicker.disabled is true', async () => {
      const dataView = {
        ...stubIndexPattern,
        timeFieldName: undefined,
      };
      render(
        wrapWithPicker({
          query: kqlQuery,
          isDirty: false,
          screenTitle: 'Another Screen',
          timeHistory: mockTimeHistory,
          indexPatterns: [dataView],
          showDatePicker: { disabled: true },
          dateRangeFrom: 'now-7d',
          dateRangeTo: 'now',
        })
      );

      await waitFor(() => {
        if (useNewPicker) {
          expect(screen.getByTestId('dateRangePickerControlButton')).toBeDisabled();
        } else {
          expect(screen.getByTestId('kbnQueryBar-datePicker-disabled')).toBeInTheDocument();
        }
      });
    });

    it('Should keep the KQL date picker enabled when no timeFieldName exists', async () => {
      const dataView = {
        ...stubIndexPattern,
        timeFieldName: undefined,
      };
      render(
        wrapWithPicker({
          query: kqlQuery,
          isDirty: false,
          screenTitle: 'Another Screen',
          timeHistory: mockTimeHistory,
          indexPatterns: [dataView],
          showDatePicker: true,
          dateRangeFrom: 'now-7d',
          dateRangeTo: 'now',
        })
      );

      await waitFor(() => {
        expect(screen.getByTestId(pickerButtonTestSubj)).toBeEnabled();
        expect(screen.queryByTestId('kbnQueryBar-datePicker-disabled')).not.toBeInTheDocument();
      });
    });

    it('Should keep the KQL date picker enabled when showDatePicker.disabled is false', async () => {
      const dataView = {
        ...stubIndexPattern,
        timeFieldName: undefined,
      };
      render(
        wrapWithPicker({
          query: kqlQuery,
          isDirty: false,
          screenTitle: 'Another Screen',
          timeHistory: mockTimeHistory,
          indexPatterns: [dataView],
          showDatePicker: { disabled: false },
          dateRangeFrom: 'now-7d',
          dateRangeTo: 'now',
        })
      );

      await waitFor(() => {
        expect(screen.getByTestId(pickerButtonTestSubj)).toBeEnabled();
        expect(screen.queryByTestId('kbnQueryBar-datePicker-disabled')).not.toBeInTheDocument();
      });
    });

    it('Should hide ES|QL UI when query input is disabled', async () => {
      render(
        wrapWithPicker({
          query: esqlQuery,
          isDirty: false,
          screenTitle: 'SQL Screen',
          timeHistory: mockTimeHistory,
          indexPatterns: [stubIndexPattern],
          showQueryInput: false,
          showDatePicker: true,
          showQueryMenu: false,
          dateRangeFrom: 'now-7d',
          dateRangeTo: 'now',
        })
      );

      await waitFor(() => {
        expect(screen.queryByTestId('unifiedTextLangEditor')).not.toBeInTheDocument();
        expect(screen.getByTestId(pickerButtonTestSubj)).toBeInTheDocument();
        expect(within(screen.getByTestId('querySubmitButton')).getByText('Refresh')).toBeVisible();
      });
    });
  });

  describe('date range picker preset persistence', () => {
    const renderWithDatePicker = () =>
      render(
        wrapQueryBarTopRowInContext({
          query: kqlQuery,
          screenTitle: 'Another Screen',
          isDirty: false,
          indexPatterns: [stubIndexPattern],
          timeHistory: mockTimeHistory,
        })
      );

    it('enables the presets hook when the new picker and persistence flag are enabled', async () => {
      useNewDateRangePickerFlag = true;
      usePresetPersistenceFlag = true;

      renderWithDatePicker();

      await waitFor(() => {
        expect(mockUseDateRangePickerPresets).toHaveBeenCalledWith(
          expect.objectContaining({
            service: expect.objectContaining({ getPresets$: expect.any(Function) }),
            persistenceEnabled: true,
            notifications: startMock.notifications,
          })
        );
      });
    });

    it('disables the presets hook when persistence is disabled', async () => {
      useNewDateRangePickerFlag = true;
      usePresetPersistenceFlag = false;

      renderWithDatePicker();

      await waitFor(() => {
        expect(mockUseDateRangePickerPresets).toHaveBeenCalledWith(
          expect.objectContaining({
            persistenceEnabled: false,
          })
        );
      });
    });

    it('disables the presets hook on the legacy picker path', async () => {
      useNewDateRangePickerFlag = false;
      usePresetPersistenceFlag = true;

      renderWithDatePicker();

      await waitFor(() => {
        expect(mockUseDateRangePickerPresets).toHaveBeenCalledWith(
          expect.objectContaining({
            persistenceEnabled: false,
          })
        );
      });
    });
  });

  describe('auto-refresh-only mode (new picker)', () => {
    const renderAutoRefreshOnly = (onRefreshChange: jest.Mock) =>
      render(
        wrapQueryBarTopRowInContext({
          isDirty: false,
          timeHistory: mockTimeHistory,
          showDatePicker: false,
          showAutoRefreshOnly: true,
          isRefreshPaused: true,
          refreshInterval: 5000,
          onRefreshChange,
        })
      );

    beforeEach(() => {
      useNewDateRangePickerFlag = true;
    });

    it('renders the picker readOnly with an operable play/pause button even when refresh starts paused', async () => {
      renderAutoRefreshOnly(jest.fn());

      await waitFor(() => {
        // Time filter is off: hidden marker present, control inert.
        expect(screen.getByTestId('kbnQueryBar-datePicker-disabled')).toBeInTheDocument();
        expect(screen.getByTestId('dateRangePickerControlButton')).toBeDisabled();
        // Auto-refresh stays operable despite the paused-on-load state.
        expect(screen.getByTestId('dateRangePickerAutoRefreshButton')).toBeEnabled();
      });
    });

    it('starts the refresh timer when the play button is clicked', async () => {
      const onRefreshChange = jest.fn();
      renderAutoRefreshOnly(onRefreshChange);

      await waitFor(() => {
        expect(screen.getByTestId('dateRangePickerAutoRefreshButton')).toBeEnabled();
      });
      await userEvent.click(screen.getByTestId('dateRangePickerAutoRefreshButton'));

      expect(onRefreshChange).toHaveBeenCalledWith({ isPaused: false, refreshInterval: 5000 });
    });
  });

  describe('manual refresh with a relative date range (new picker)', () => {
    const initialNow = new Date('2026-06-04T12:00:00.000Z');

    beforeEach(() => {
      useNewDateRangePickerFlag = true;
      // Pin to UTC so the asserted times are deterministic across machines.
      moment.tz.setDefault('UTC');
      jest.useFakeTimers().setSystemTime(initialNow);
    });

    afterEach(() => {
      jest.useRealTimers();
      moment.tz.setDefault('Browser');
    });

    const hoverPickerTooltipText = () => {
      fireEvent.mouseOver(screen.getByTestId('dateRangePickerControlButton'));
      return screen.getByRole('tooltip').textContent;
    };

    it('re-resolves the displayed bounds on Refresh while keeping the relative range', async () => {
      const onSubmit = jest.fn();
      render(
        wrapQueryBarTopRowInContext({
          isDirty: false,
          timeHistory: mockTimeHistory,
          showDatePicker: true,
          dateRangeFrom: 'now-15m',
          dateRangeTo: 'now',
          onSubmit,
        })
      );
      await waitFor(() => {
        expect(screen.getByTestId('dateRangePickerControlButton')).toBeEnabled();
      });

      expect(hoverPickerTooltipText()).toContain('12:00:00.000');

      jest.setSystemTime(new Date(initialNow.getTime() + 5 * 60_000));
      fireEvent.click(screen.getByTestId('querySubmitButton'));

      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ dateRange: { from: 'now-15m', to: 'now' } }),
        expect.anything()
      );
      expect(hoverPickerTooltipText()).toContain('12:05:00.000');
    });

    it('resolves the displayed bounds against the search session "now" while showing cached results', async () => {
      const data = dataPluginMock.createStartContract();
      jest.mocked(data.nowProvider.get).mockReturnValue(new Date('2026-06-04T11:42:00.000Z'));
      render(
        wrapQueryBarTopRowInContext(
          {
            isDirty: false,
            timeHistory: mockTimeHistory,
            showDatePicker: true,
            dateRangeFrom: 'now-15m',
            dateRangeTo: 'now',
            cachedResultsLoadedAt: '2026-06-04T11:42:00.000Z',
          },
          { servicesOverride: { data } }
        )
      );
      await waitFor(() => {
        expect(screen.getByTestId('dateRangePickerControlButton')).toBeEnabled();
      });

      expect(hoverPickerTooltipText()).toContain('11:27:00.000 → Jun 4, 2026, 11:42:00.000');
    });
  });

  describe('legacy date picker props', () => {
    beforeEach(() => {
      useNewDateRangePickerFlag = false;
    });

    const renderLegacyPicker = (props: Record<string, unknown> = {}) =>
      render(
        wrapQueryBarTopRowInContext({
          enableDateRangePicker: false,
          isDirty: false,
          timeHistory: mockTimeHistory,
          ...props,
        })
      );

    const openQuickSelect = async () => {
      await userEvent.click(await screen.findByTestId('superDatePickerToggleQuickMenuButton'));
    };

    it('uses the quick ranges from the advanced setting by default', async () => {
      renderLegacyPicker();
      await openQuickSelect();

      expect(await screen.findByText('Today')).toBeInTheDocument();
    });

    it('replaces the quick ranges from the advanced setting with commonlyUsedRanges', async () => {
      renderLegacyPicker({
        legacyDatePickerProps: {
          commonlyUsedRanges: [{ start: 'now-3d', end: 'now', label: 'Last 3 days' }],
        },
      });
      await openQuickSelect();

      expect(await screen.findByText('Last 3 days')).toBeInTheDocument();
      expect(screen.queryByText('Today')).not.toBeInTheDocument();
    });

    describe('minDate', () => {
      beforeEach(() => {
        Element.prototype.scrollIntoView = jest.fn();
      });

      const openStartDateCalendar = async () => {
        await userEvent.click(await screen.findByTestId('superDatePickerstartDatePopoverButton'));
        await waitFor(() => {
          expect(document.querySelector('.react-datepicker')).toBeInTheDocument();
        });
      };

      const getDisabledDays = () =>
        document.querySelectorAll('.react-datepicker__day--disabled').length;

      it('does not disable calendar days when minDate is not provided', async () => {
        renderLegacyPicker({
          dateRangeFrom: '2026-01-20T00:00:00.000Z',
          dateRangeTo: 'now',
        });
        await openStartDateCalendar();

        expect(getDisabledDays()).toBe(0);
      });

      it('disables the calendar days before minDate', async () => {
        renderLegacyPicker({
          dateRangeFrom: '2026-01-20T00:00:00.000Z',
          dateRangeTo: 'now',
          legacyDatePickerProps: { minDate: moment('2026-01-15T00:00:00.000Z') },
        });
        await openStartDateCalendar();

        expect(getDisabledDays()).toBeGreaterThan(0);
      });
    });
  });
});

describe('SharingMetaFields', () => {
  it('Should render the component with data-shared-timefilter-duration if time is set correctly', () => {
    const from = '2023-04-07';
    const to = '2023-04-08';
    const { getByTestId } = render(
      <SharingMetaFields from={from} to={to} dateFormat="MMM D, YYYY" />
    );

    const element = getByTestId('dataSharedTimefilterDuration');
    expect(element).toBeInTheDocument();
    expect(element).toHaveAttribute(
      'data-shared-timefilter-duration',
      'Apr 7, 2023 to Apr 8, 2023'
    );
  });

  it('Should convert to absolute correctly', () => {
    jest.useFakeTimers().setSystemTime(new Date('2024-10-21T10:19:31.254Z'));

    const from = 'now-1d/d';
    const to = 'now-1d/d';
    const { getByTestId } = render(
      <SharingMetaFields from={from} to={to} dateFormat="MMM D, YYYY @ HH:mm:ss" />
    );

    const element = getByTestId('dataSharedTimefilterDuration');
    expect(element).toBeInTheDocument();
    expect(element).toHaveAttribute(
      'data-shared-timefilter-duration',
      'Oct 20, 2024 @ 00:00:00 to Oct 20, 2024 @ 23:59:59'
    );
  });

  it('Should render the component without data-shared-timefilter-duration if time is not set correctly', () => {
    // Mock console.warn to suppress moment.js warnings about invalid date format
    const consoleSpy = jest.spyOn(console, 'warn').mockImplementation();

    const { getByTestId } = render(
      <SharingMetaFields from="boom" to="now" dateFormat="MMM D, YYYY @ HH:mm:ss.SSS" />
    );

    const element = getByTestId('dataSharedTimefilterDuration');
    expect(element).toBeInTheDocument();
    expect(element).not.toHaveAttribute('data-shared-timefilter-duration');

    consoleSpy.mockRestore();
  });
});
