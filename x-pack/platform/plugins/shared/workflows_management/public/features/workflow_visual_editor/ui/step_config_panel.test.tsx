/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux-v7';
import { parseDocument } from 'yaml';
import { I18nProvider } from '@kbn/i18n-react';
import type { ConnectorContractUnion, WorkflowYaml } from '@kbn/workflows';
import { SET_ALERTS_STATUS_CONTRACT } from '@kbn/workflows/spec/kibana/overrides/kibana.set_alerts_status';
import { z } from '@kbn/zod/v4';
import { emptyWorkflowContextRegistry } from './empty_workflow_context_registry.mock';
import { StepConfigPanel } from './step_config_panel';
import { createMockStore } from '../../../entities/workflows/store/__mocks__/store.mock';
import { insertIntoActiveDataReferenceTarget } from '../../../shared/lib/active_data_reference_insert_target';

jest.mock('@kbn/code-editor', () =>
  jest.requireActual('../test_utils/mock_code_editor').createCodeEditorModuleMock()
);

jest.mock('@kbn/monaco', () => ({
  XJSON_LANG_ID: 'xjson',
  YAML_LANG_ID: 'yaml',
  ESQL_LANG_ID: 'esql',
}));

jest.mock('@kbn/esql-editor', () => {
  const MockReact = jest.requireActual('react');
  return {
    __esModule: true,
    default: ({
      query,
      onTextLangQueryChange,
    }: {
      query: { esql: string };
      onTextLangQueryChange: (q: { esql: string }) => void;
    }) =>
      MockReact.createElement('textarea', {
        'data-test-subj': 'mocked-esql-editor',
        value: query?.esql ?? '',
        onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
          onTextLangQueryChange({ esql: e.target.value }),
      }),
  };
});
// The ES|QL query field validates with the workflow's callbacks; these tests are not about that.
jest.mock('../../../hooks/use_kibana', () => ({ useKibana: () => ({ services: {} }) }));
jest.mock(
  '../../../widgets/workflow_yaml_editor/lib/esql_validation/use_workflow_esql_callbacks',
  () => ({ useWorkflowEsqlCallbacks: () => ({}) })
);

jest.mock('@kbn/workflows-ui', () =>
  jest.requireActual('../test_utils/mock_workflows_ui').createWorkflowsUiModuleMock()
);
jest.mock('../model/use_step_output_samples', () => ({
  useStepOutputSamples: () => ({ byStep: {}, isFullRunInProgress: false }),
}));
jest.mock('../../../shared/ui/step_icons/step_icon', () => ({
  StepIcon: () => <span data-test-subj="mocked-step-icon" />,
}));

const connectors: ConnectorContractUnion[] = [
  {
    type: 'slack',
    hasConnectorId: 'required',
    paramsSchema: z.object({
      message: z.string(),
      query: z.record(z.string(), z.unknown()).optional(),
    }),
    outputSchema: z.unknown(),
    summary: 'Slack',
    description: null,
  } as unknown as ConnectorContractUnion,
];

const FRAGMENT = `name: notify # step comment
type: slack
connector-id: abc
x-owner: team-a
with:
  message: "Hi {{ inputs.user }}"
  # trailing comment
`;

const renderPanel = (overrides: Partial<React.ComponentProps<typeof StepConfigPanel>> = {}) => {
  const onClose = jest.fn();
  const onRevert = jest.fn();
  const onFragmentChange = jest.fn();
  const view = render(
    <Provider store={createMockStore()}>
      <I18nProvider>
        <StepConfigPanel
          registry={emptyWorkflowContextRegistry}
          mode="edit"
          stepType="slack"
          initialFragment={FRAGMENT}
          connectors={connectors}
          onClose={onClose}
          onRevert={onRevert}
          onFragmentChange={onFragmentChange}
          {...overrides}
        />
      </I18nProvider>
    </Provider>
  );
  return { onClose, onRevert, onFragmentChange, unmount: view.unmount };
};

/**
 * Text fields are a read view (chips) until focused; focusing mounts the single-line editor,
 * mocked here as a textarea carrying the same test id. Returns the element to type into.
 */
const activateField = (testId: string): HTMLElement => {
  const element = screen.getByTestId(testId);
  if (element.getAttribute('data-mode') === 'read') fireEvent.focusIn(element);
  return screen.getByTestId(testId);
};

const expandSettingsAccordion = () => {
  const accordion = screen.getByTestId('workflowStepConfigPanelAccordion-settings');
  const trigger = accordion.querySelector('button');
  if (!trigger) {
    throw new Error('Settings accordion trigger not found');
  }
  fireEvent.click(trigger);
};

describe('StepConfigPanel', () => {
  it('renders the instance name as the title', () => {
    renderPanel();
    expect(screen.getByTestId('workflowStepConfigPanelTitle')).toHaveTextContent('notify');
    expect(screen.queryByText(/Configure/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflowStepConfigField-name')).not.toBeInTheDocument();
    expect(activateField('workflowStepConfigField-with.message')).toHaveValue(
      'Hi {{ inputs.user }}'
    );
    // Humanized labels — not raw YAML keys. Name lives in the header only.
    expect(screen.queryByText('Name')).not.toBeInTheDocument();
    expect(screen.getByText('Connector id')).toBeInTheDocument();
    expect(screen.getByText('Message')).toBeInTheDocument();
    // Uncurated optionals stay behind "Add optional field" until chosen.
    expect(screen.queryByTestId('workflowStepConfigField-with.query')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigAddOptionalField')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('workflowStepConfigAddOptionalField'));
    fireEvent.click(screen.getByTestId('workflowStepConfigAddOptionalOption-with.query'));
    expect(screen.getByTestId('workflowStepConfigField-with.query')).toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigRemoveOptional-with.query')).toBeInTheDocument();
    const settingsAccordion = screen.getByTestId('workflowStepConfigPanelAccordion-settings');
    expect(settingsAccordion).not.toHaveClass('euiAccordion-isOpen');
    expandSettingsAccordion();
    expect(settingsAccordion).toHaveClass('euiAccordion-isOpen');
    const errorHandling = screen.getByTestId('workflowStepConfigErrorHandlingSection');
    expect(errorHandling).toBeInTheDocument();
    // Error handling is one part of Advanced, so it is titled as a subsection.
    expect(
      within(errorHandling).getByRole('heading', { name: 'Error handling' })
    ).toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigPanelAccordion-inputs')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowStepConfigConfiguration')).not.toBeInTheDocument();
    // Casing-only labels skip the YAML-key hint.
    expect(screen.queryByTestId('workflowStepConfigFieldKey-with.message')).not.toBeInTheDocument();
    // query is a JSON code field; message is a plain text field.
    expect(screen.getByTestId('workflowStepConfigField-with.query')).toHaveAttribute(
      'data-language',
      'json'
    );
    // Reference-capable text inputs get an enabled "@" affordance.
    for (const affordance of screen.getAllByTestId('workflowStepConfigDataReference')) {
      expect(affordance).toBeEnabled();
    }
  });

  it('uses the catalog display name as the title when inserting before a name exists', () => {
    renderPanel({
      mode: 'insert',
      actionLabel: 'Slack Message',
      initialFragment: 'type: slack\nconnector-id: abc\nwith:\n  message: hi\n',
    });
    expect(screen.getByTestId('workflowStepConfigPanelTitle')).toHaveTextContent('Slack Message');
    expect(screen.getByTestId('workflowStepConfigPanelTypeSubtitle')).toHaveTextContent(/^slack$/);
  });

  describe('a connector id with text around its reference', () => {
    const MIXED = 'name: notify\ntype: slack\nconnector-id: "{{ a }} a"\nwith:\n  message: hi\n';
    const isChosen = (testId: string) =>
      screen.getByTestId(testId).getAttribute('aria-pressed') === 'true';

    it('is on Data when the panel is opened, not on Fixed', () => {
      renderPanel({ initialFragment: MIXED });
      expect(isChosen('workflowStepConfigField-connector-id-source-data')).toBe(true);
      expect(isChosen('workflowStepConfigField-connector-id-source-fixed')).toBe(false);
      // The connector list is the Fixed side: it must not hold the text.
      expect(
        screen.queryByTestId('workflowStepConfigField-connector-id')?.querySelector('input')
      ).toBeNull();
      expect(screen.getByTestId('workflowStepConfigField-connector-id')).toHaveAttribute(
        'data-mode',
        'read'
      );
    });

    it('stays on Data when the panel is closed and opened again', () => {
      const first = renderPanel({ initialFragment: MIXED });
      first.unmount();
      renderPanel({ initialFragment: MIXED });
      expect(isChosen('workflowStepConfigField-connector-id-source-data')).toBe(true);
    });

    it('is cleared when the field goes back to Fixed, as a whole reference is', () => {
      const { onFragmentChange } = renderPanel({ initialFragment: MIXED });
      fireEvent.click(screen.getByTestId('workflowStepConfigField-connector-id-source-fixed'));
      expect(onFragmentChange.mock.calls.pop()?.[0]).not.toMatch(/\{\{ a \}\}/);
      expect(isChosen('workflowStepConfigField-connector-id-source-fixed')).toBe(true);
    });
  });

  describe('empty required fields', () => {
    const EMPTY_MESSAGE = 'name: notify\ntype: slack\nconnector-id: abc\nwith:\n  message: ""\n';

    it('flags an empty required field as soon as an existing step is opened', () => {
      renderPanel({ mode: 'edit', initialFragment: EMPTY_MESSAGE });
      expect(screen.getByText('Message is required')).toBeInTheDocument();
    });

    it('leaves a step that was just inserted alone until its field is left', () => {
      renderPanel({ mode: 'insert', initialFragment: EMPTY_MESSAGE });
      expect(screen.queryByText('Message is required')).not.toBeInTheDocument();
    });

    it('does not flag it in a read-only panel', () => {
      renderPanel({ mode: 'edit', readOnly: true, initialFragment: EMPTY_MESSAGE });
      expect(screen.queryByText('Message is required')).not.toBeInTheDocument();
    });

    it('does not flag a required field that has a value', () => {
      renderPanel({ mode: 'edit' });
      expect(screen.queryByText(/is required/)).not.toBeInTheDocument();
    });
  });

  describe('header run and delete controls', () => {
    it('runs the step from the header play button, in the editable panel too', () => {
      const onRunStep = jest.fn();
      renderPanel({ onRunStep });

      fireEvent.click(screen.getByTestId('workflowStepConfigPanelRunStep'));

      expect(onRunStep).toHaveBeenCalledTimes(1);
    });

    it('keeps Delete alone in the ⋯ menu, and runs it', async () => {
      const onDeleteStep = jest.fn();
      renderPanel({ onDeleteStep });
      expect(screen.queryByTestId('workflowStepConfigPanelMenuPanel')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('workflowStepConfigPanelMenuButton'));
      const menu = screen.getByTestId('workflowStepConfigPanelMenuPanel');
      expect(within(menu).getAllByRole('button')).toHaveLength(1);

      fireEvent.click(screen.getByTestId('workflowStepConfigPanelMenuDelete'));

      expect(onDeleteStep).toHaveBeenCalledTimes(1);
      await waitFor(() =>
        expect(screen.queryByTestId('workflowStepConfigPanelMenuPanel')).not.toBeInTheDocument()
      );
    });

    it('labels the delete for an error route as removing it', () => {
      renderPanel({ onDeleteStep: jest.fn(), isFallbackStep: true });

      fireEvent.click(screen.getByTestId('workflowStepConfigPanelMenuButton'));

      expect(screen.getByTestId('workflowStepConfigPanelMenuDelete')).toHaveTextContent(
        'Remove error route'
      );
    });

    it('shows neither control without a handler', () => {
      renderPanel();

      expect(screen.queryByTestId('workflowStepConfigPanelRunStep')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowStepConfigPanelMenuButton')).not.toBeInTheDocument();
    });

    it('shows neither control for a step that is not in the workflow yet', () => {
      renderPanel({ mode: 'insert', onRunStep: jest.fn(), onDeleteStep: jest.fn() });

      expect(screen.queryByTestId('workflowStepConfigPanelRunStep')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowStepConfigPanelMenuButton')).not.toBeInTheDocument();
    });
  });

  describe('read-only', () => {
    it('shows the step without any way to add, remove, rename or reset', () => {
      renderPanel({ readOnly: true });

      expect(screen.getByTestId('workflowStepConfigPanelTitle')).toHaveTextContent('notify');
      expect(screen.getByTestId('workflowStepConfigField-with.message')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowStepConfigAddOptionalField')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowStepConfigPanelEditName')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowStepConfigPanelResetNode')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowStepConfigPanelRemoveNode')).not.toBeInTheDocument();
    });

    it('does not remove an optional field that already has a value', () => {
      renderPanel({
        readOnly: true,
        initialFragment: `${FRAGMENT}`.replace('with:', 'with:\n  query:\n    a: 1'),
      });

      expect(screen.getByTestId('workflowStepConfigField-with.query')).toBeInTheDocument();
      expect(
        screen.queryByTestId('workflowStepConfigRemoveOptional-with.query')
      ).not.toBeInTheDocument();
    });

    it('keeps a text with line breaks a preview that opens the expanded editor, so no edit flattens it', () => {
      const { onFragmentChange } = renderPanel({
        initialFragment: FRAGMENT.replace('"Hi {{ inputs.user }}"', '"line one\\nline two"'),
      });

      const writes = onFragmentChange.mock.calls.length;

      const field = screen.getByTestId('workflowStepConfigField-with.message');
      fireEvent.focusIn(field);
      expect(field).toHaveAttribute('data-mode', 'read');
      fireEvent.click(field);

      expect(screen.getByTestId('workflowFieldEditorSubFlyoutTextarea')).toHaveValue(
        'line one\nline two'
      );
      expect(onFragmentChange).toHaveBeenCalledTimes(writes);
    });

    it('keeps a text field a preview: focusing it never mounts the editor', () => {
      renderPanel({ readOnly: true });

      const field = screen.getByTestId('workflowStepConfigField-with.message');
      expect(field).toHaveAttribute('data-mode', 'read');
      fireEvent.focusIn(field);
      fireEvent.click(field);

      expect(screen.getByTestId('workflowStepConfigField-with.message')).toHaveAttribute(
        'data-mode',
        'read'
      );
      expect(screen.getByTestId('workflowStepConfigField-with.message')).toHaveAttribute(
        'aria-readonly',
        'true'
      );
    });

    it('disables the Advanced settings but still lets them be opened and read', () => {
      renderPanel({ readOnly: true });

      expandSettingsAccordion();

      expect(screen.getByTestId('workflowStepConfigPanelSettings')).toBeDisabled();
      expect(screen.getByTestId('workflowStepConfigErrorHandlingSection')).toBeInTheDocument();
    });

    it('never reports a fragment change', () => {
      const { onFragmentChange } = renderPanel({ readOnly: true });

      expect(onFragmentChange).not.toHaveBeenCalled();
    });

    it('offers Open in YAML in the footer and the play button in the header, in place of Reset', () => {
      const onOpenInYaml = jest.fn();
      const onRunStep = jest.fn();
      renderPanel({ readOnly: true, onOpenInYaml, onRunStep });

      fireEvent.click(screen.getByTestId('workflowStepConfigPanelOpenInYaml'));
      fireEvent.click(screen.getByTestId('workflowStepConfigPanelRunStep'));

      expect(onOpenInYaml).toHaveBeenCalledTimes(1);
      expect(onRunStep).toHaveBeenCalledTimes(1);
    });

    it('omits Run step when the user cannot run it', () => {
      renderPanel({ readOnly: true, onOpenInYaml: jest.fn() });

      expect(screen.getByTestId('workflowStepConfigPanelOpenInYaml')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowStepConfigPanelRunStep')).not.toBeInTheDocument();
    });

    it('closes without a discard prompt', () => {
      const { onClose } = renderPanel({ readOnly: true });

      fireEvent.click(screen.getByTestId('workflowStepConfigPanelClose'));

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('workflowStepConfigPanelDiscardModal')).not.toBeInTheDocument();
    });

    it('stays editable by default (positive control)', () => {
      const { onFragmentChange } = renderPanel();

      expect(screen.getByTestId('workflowStepConfigAddOptionalField')).toBeInTheDocument();
      expect(screen.getByTestId('workflowStepConfigPanelEditName')).toBeInTheDocument();
      expect(screen.getByTestId('workflowStepConfigPanelResetNode')).toBeInTheDocument();
      expect(onFragmentChange).toHaveBeenCalled();
    });
  });

  describe('field descriptions', () => {
    const SHORT = 'Where to look.';
    const LONG =
      'The full text of a long description that no longer fits in two lines of the panel, ' +
      'and goes on to explain every option in detail.';
    const describedConnectors: ConnectorContractUnion[] = [
      {
        type: 'described',
        hasConnectorId: false,
        paramsSchema: z.object({
          short: z.number().describe(SHORT),
          long: z.number().describe(LONG),
          fixed: z
            .number()
            .optional()
            .describe(LONG)
            .meta({ workflowForm: { templatable: false } }),
        }),
        outputSchema: z.unknown(),
        summary: 'Described',
        description: null,
      } as unknown as ConnectorContractUnion,
    ];
    const renderDescribed = (
      fragment = 'name: d\ntype: described\nwith:\n  short: 1\n  long: 2\n'
    ) =>
      renderPanel({
        stepType: 'described',
        connectors: describedConnectors,
        initialFragment: fragment,
      });
    const row = (key: string) =>
      screen
        .getByTestId(`workflowStepConfigField-with.${key}`)
        .closest('.workflowStepConfigFieldRow') as HTMLElement;
    // Generated ids are constant under jest, so find each row's own description element.
    const descriptionIn = (key: string) =>
      row(key).querySelector('[id^="workflowStepConfigDescription"]') as HTMLElement;
    const isDescribedBy = (key: string) =>
      (
        screen
          .getByTestId(`workflowStepConfigField-with.${key}`)
          .getAttribute('aria-describedby') ?? ''
      )
        .split(' ')
        .includes(descriptionIn(key).id);
    const icon = (key: string) =>
      within(row(key)).queryByTestId('workflowStepConfigFieldDescriptionIcon');

    // Number fields are plain EUI inputs, so the row wires `aria-describedby` to them itself.
    // jsdom has no layout, so a description counts as too long once it has more characters than
    // `charsPerTwoLines`: a stand-in for the wrapped height of the hidden, two-line-clamped copy.
    let charsPerTwoLines = 60;
    const resizeCallbacks: Array<() => void> = [];
    const originalResizeObserver = global.ResizeObserver;
    const isMeasurer = (element: HTMLElement) =>
      element.id.startsWith('workflowStepConfigDescription');
    // The inline help is whatever the control is described by, other than the hidden measurer copy
    // of the description: the row's own help text, which it wires to the control by id. Ids are
    // constant under jest, so each id is looked up within its own row.
    const inlineHelpIn = (key: string): HTMLElement | null => {
      const describedBy = (
        screen
          .getByTestId(`workflowStepConfigField-with.${key}`)
          .getAttribute('aria-describedby') ?? ''
      ).split(' ');
      return (
        Array.from(row(key).querySelectorAll<HTMLElement>('[id]')).find(
          (element) => describedBy.includes(element.id) && !isMeasurer(element)
        ) ?? null
      );
    };
    const hasInlineHelp = (key: string) => inlineHelpIn(key) !== null;

    beforeEach(() => {
      charsPerTwoLines = 60;
      resizeCallbacks.length = 0;
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
        configurable: true,
        get(this: HTMLElement) {
          return isMeasurer(this) ? 36 : 0;
        },
      });
      Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
        configurable: true,
        get(this: HTMLElement) {
          if (!isMeasurer(this)) return 0;
          return (this.textContent?.length ?? 0) > charsPerTwoLines ? 72 : 36;
        },
      });
      global.ResizeObserver = jest.fn().mockImplementation((callback: () => void) => ({
        observe: () => resizeCallbacks.push(callback),
        unobserve: jest.fn(),
        disconnect: jest.fn(),
      })) as unknown as typeof ResizeObserver;
    });

    afterEach(() => {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight;
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollHeight;
      global.ResizeObserver = originalResizeObserver;
    });

    it('keeps a short description under its control, with no icon', () => {
      renderDescribed();
      const help = inlineHelpIn('short');
      expect(help).not.toBeNull();
      expect(help).toHaveTextContent(new RegExp(`^${SHORT}$`));
      expect(help).toBeVisible();
      expect(icon('short')).toBeNull();
    });

    // The parts of a field's label, in order: title, YAML key and "Optional" when present, icon slot.
    const labelParts = (key: string) =>
      Array.from(
        (row(key).querySelector('label')?.firstElementChild as HTMLElement).children
      ) as HTMLElement[];

    it('moves a long description behind an info icon at the end of the label', () => {
      renderDescribed();
      expect(hasInlineHelp('long')).toBe(false);
      const parts = labelParts('long');
      expect(parts[0]).toHaveTextContent(/^Long$/);
      expect(parts[parts.length - 1]).toContainElement(icon('long'));
    });

    it('puts the icon after the "Optional" marker', () => {
      renderDescribed('name: d\ntype: described\nwith:\n  short: 1\n  long: 2\n  fixed: 3\n');
      const parts = labelParts('fixed');
      expect(parts[parts.length - 2]).toHaveTextContent('Optional');
      expect(parts[parts.length - 1]).toContainElement(icon('fixed'));
    });

    it('does not let a click on the icon reach the control the label points at', () => {
      renderDescribed();
      // `fireEvent` returns false when the event was cancelled, which stops label activation.
      expect(fireEvent.click(icon('long')!)).toBe(false);
    });

    it('keeps the full description attached to the control while it is moved', () => {
      renderDescribed();
      expect(descriptionIn('long')).toHaveTextContent(LONG);
      expect(isDescribedBy('long')).toBe(true);
      // A short one is the row's own help text, which the row wires up itself.
      expect(inlineHelpIn('short')).toHaveTextContent(SHORT);
    });

    it('follows the panel width: a description that stops fitting moves behind the icon', () => {
      charsPerTwoLines = 500;
      renderDescribed();
      expect(icon('long')).toBeNull();
      expect(hasInlineHelp('long')).toBe(true);

      charsPerTwoLines = 60;
      act(() => resizeCallbacks.forEach((callback) => callback()));
      expect(icon('long')).toBeInTheDocument();
      expect(hasInlineHelp('long')).toBe(false);
    });

    it('keeps the fixed-only hint under the control when only the description moves', () => {
      renderDescribed('name: d\ntype: described\nwith:\n  short: 1\n  long: 2\n  fixed: 3\n');
      expect(icon('fixed')).toBeInTheDocument();
      const help = inlineHelpIn('fixed');
      expect(help).not.toBeNull();
      expect(help).toHaveTextContent('Read exactly as typed. Not a template.');
    });

    it('keeps a moved description reachable while the field shows an error', () => {
      renderDescribed('name: d\ntype: described\nwith:\n  short: 1\n');
      fireEvent.change(activateField('workflowStepConfigField-with.long'), {
        target: { value: '' },
      });
      fireEvent.blur(screen.getByTestId('workflowStepConfigField-with.long'));
      expect(screen.getByTestId('workflowStepConfigField-with.long')).toHaveAttribute(
        'aria-invalid',
        'true'
      );
      expect(icon('long')).toBeInTheDocument();
      expect(isDescribedBy('long')).toBe(true);
    });
  });

  describe('step type subtitle', () => {
    const subtitle = () => screen.getByTestId('workflowStepConfigPanelTypeSubtitle');

    it('shows the raw type id under the name, without the friendly label', () => {
      renderPanel({ actionLabel: 'Slack Message' });
      expect(subtitle()).toHaveTextContent(/^slack$/);
      expect(subtitle().tagName).toBe('CODE');
      expect(subtitle()).toHaveAttribute('title', 'slack');
    });

    it('shows the id of a type the catalog does not know', () => {
      renderPanel({
        stepType: 'acme.doSomethingOdd',
        initialFragment: 'name: notify\ntype: acme.doSomethingOdd\n',
      });
      expect(subtitle()).toHaveTextContent(/^acme\.doSomethingOdd$/);
    });

    it('stays outside the rename button, so clicking it does not edit the name', () => {
      renderPanel({ actionLabel: 'Slack Message' });
      expect(screen.getByTestId('workflowStepConfigPanelTitle')).not.toContainElement(subtitle());
      fireEvent.click(subtitle());
      expect(screen.queryByTestId('workflowStepConfigPanelNameInput')).not.toBeInTheDocument();
    });

    it('stays visible while the name is being edited', () => {
      renderPanel({ actionLabel: 'Slack Message' });
      fireEvent.click(screen.getByTestId('workflowStepConfigPanelTitle'));
      expect(screen.getByTestId('workflowStepConfigPanelNameInput')).toBeInTheDocument();
      expect(subtitle()).toHaveTextContent(/^slack$/);
    });

    it('describes the panel, so the type is announced with the title', () => {
      renderPanel({ actionLabel: 'Slack Message' });
      expect(screen.getByTestId('workflowStepConfigPanel')).toHaveAttribute(
        'aria-describedby',
        subtitle().id
      );
    });
  });

  it('edits the step name inline in the header', () => {
    renderPanel();
    expect(screen.getByTestId('workflowStepConfigPanelTitle')).toHaveTextContent('notify');
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelTitle'));
    const input = screen.getByTestId('workflowStepConfigPanelNameInput');
    fireEvent.change(input, { target: { value: 'Close Alert False Positive' } });
    expect(input).toHaveValue('Close Alert False Positive');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByTestId('workflowStepConfigPanelTitle')).toHaveTextContent(
      'Close Alert False Positive'
    );
  });

  it('reverts header name edits on Escape and rejects empty names', () => {
    renderPanel();
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelTitle'));
    const input = screen.getByTestId('workflowStepConfigPanelNameInput');
    fireEvent.change(input, { target: { value: 'temp' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.getByTestId('workflowStepConfigPanelTitle')).toHaveTextContent('notify');

    fireEvent.click(screen.getByTestId('workflowStepConfigPanelTitle'));
    const again = screen.getByTestId('workflowStepConfigPanelNameInput');
    fireEvent.change(again, { target: { value: '   ' } });
    fireEvent.keyDown(again, { key: 'Enter' });
    expect(screen.getByTestId('workflowStepConfigPanelNameError')).toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigPanelNameInput')).toBeInTheDocument();
  });

  it('prettifies types that lack a catalog display name for the insert title fallback', () => {
    const bareConnectors: ConnectorContractUnion[] = [
      {
        type: 'kibana.createCaseDefaultSpace',
        hasConnectorId: false,
        paramsSchema: z.object({ title: z.string() }),
        outputSchema: z.unknown(),
        summary: null,
        description: null,
      } as unknown as ConnectorContractUnion,
    ];
    renderPanel({
      mode: 'insert',
      stepType: 'kibana.createCaseDefaultSpace',
      connectors: bareConnectors,
      initialFragment: 'type: kibana.createCaseDefaultSpace\nwith:\n  title: t\n',
    });
    // No instance name yet — title falls back to the prettified catalog label.
    expect(screen.getByTestId('workflowStepConfigPanelTitle')).toHaveTextContent(
      'Create case default space'
    );
    expect(screen.queryByTestId('workflowStepConfigPanelSubtitle')).not.toBeInTheDocument();
  });

  it('shows a YAML-key hint only when the label diverges from the key', () => {
    const metaConnectors: ConnectorContractUnion[] = [
      {
        type: 'hash',
        hasConnectorId: false,
        paramsSchema: z.object({
          hash: z.string().meta({ title: 'File hash' }),
          failOnError: z.boolean().optional(),
        }),
        outputSchema: z.unknown(),
        summary: 'Hash',
        description: null,
      } as unknown as ConnectorContractUnion,
    ];
    renderPanel({
      stepType: 'hash',
      connectors: metaConnectors,
      initialFragment: 'name: h\ntype: hash\nwith:\n  hash: abc\n',
    });
    expect(screen.getByText('File hash')).toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigFieldKey-with.hash')).toHaveTextContent('hash');
    // Uncurated optional → Add optional field picker.
    expect(screen.queryByText('Fail on error')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('workflowStepConfigAddOptionalField'));
    fireEvent.click(screen.getByTestId('workflowStepConfigAddOptionalOption-with.failOnError'));
    expect(screen.getByText('Fail on error')).toBeInTheDocument();
    expect(
      screen.queryByTestId('workflowStepConfigFieldKey-with.failOnError')
    ).not.toBeInTheDocument();
  });

  it('auto-reveals optional fields that already have values; others stay in the picker', () => {
    const requestConnectors: ConnectorContractUnion[] = [
      {
        type: 'kibana.request',
        hasConnectorId: false,
        paramsSchema: z.object({
          method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).optional(),
          path: z.string(),
          body: z.record(z.string(), z.unknown()).optional(),
          headers: z.record(z.string(), z.unknown()).optional(),
          query: z.record(z.string(), z.unknown()).optional(),
          form_data: z.record(z.string(), z.unknown()).optional(),
        }),
        outputSchema: z.unknown(),
        summary: 'Kibana Request',
        description: null,
      } as unknown as ConnectorContractUnion,
    ];
    const fragment = `name: req
type: kibana.request
with:
  method: GET
  path: /api/foo
  body:
    ok: true
  query:
    q: "1"
`;
    render(
      <I18nProvider>
        <StepConfigPanel
          registry={emptyWorkflowContextRegistry}
          mode="insert"
          stepType="kibana.request"
          actionLabel="Kibana Request"
          initialFragment={fragment}
          connectors={requestConnectors}
          onClose={jest.fn()}
          onRevert={jest.fn()}
        />
      </I18nProvider>
    );

    // Promoted / required fields stay inline.
    expect(screen.queryByTestId('workflowStepConfigField-name')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigField-with.method')).toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigField-with.path')).toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigField-with.body')).toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigField-with.headers')).toBeInTheDocument();

    // Valued optional query is auto-revealed; empty form_data stays in the picker.
    expect(screen.getByTestId('workflowStepConfigField-with.query')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowStepConfigField-with.form_data')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('workflowStepConfigAddOptionalField'));
    fireEvent.click(screen.getByTestId('workflowStepConfigAddOptionalOption-with.form_data'));
    expect(screen.getByTestId('workflowStepConfigField-with.form_data')).toBeInTheDocument();
  });

  it('keeps http primary fields inline and optional keys behind Add optional field', () => {
    const httpConnectors: ConnectorContractUnion[] = [
      {
        type: 'http',
        hasConnectorId: false,
        paramsSchema: z.object({
          url: z.string().optional(),
          method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).optional(),
          headers: z.record(z.string(), z.unknown()).optional(),
          body: z.unknown().optional(),
          path: z.string().optional(),
          query: z.record(z.string(), z.unknown()).optional(),
          form_data: z.record(z.string(), z.unknown()).optional(),
          fetcher: z.string().optional(),
        }),
        outputSchema: z.unknown(),
        summary: 'HTTP Request',
        description: null,
      } as unknown as ConnectorContractUnion,
    ];
    renderPanel({
      stepType: 'http',
      connectors: httpConnectors,
      initialFragment:
        'name: call\ntype: http\nwith:\n  url: https://example.com\n  method: GET\n  path: /v1\n',
    });
    expect(screen.getByTestId('workflowStepConfigField-with.url')).toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigField-with.method')).toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigField-with.headers')).toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigField-with.body')).toBeInTheDocument();
    // path already has a value → auto-revealed; other optionals stay in the picker.
    expect(screen.getByTestId('workflowStepConfigField-with.path')).toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigAddOptionalField')).toBeInTheDocument();

    // Optional stays flush-right on both promoted and picker-added fields; ✕ is hover/focus.
    const urlRow = screen
      .getByTestId('workflowStepConfigField-with.url')
      .closest('.workflowStepConfigFieldRow');
    expect(urlRow).toHaveTextContent('Optional');
    fireEvent.click(screen.getByTestId('workflowStepConfigAddOptionalField'));
    fireEvent.click(screen.getByTestId('workflowStepConfigAddOptionalOption-with.query'));
    const queryRow = screen
      .getByTestId('workflowStepConfigField-with.query')
      .closest('.workflowStepConfigFieldRow');
    expect(queryRow).toHaveTextContent('Optional');
    expect(screen.getByTestId('workflowStepConfigRemoveOptional-with.query')).toBeInTheDocument();
  });

  it('puts uncurated optionals behind Add optional field unless valued', () => {
    renderPanel({
      initialFragment:
        'name: n\ntype: slack\nconnector-id: a\nwith:\n  message: hi\n  query:\n    q: "1"\n',
    });
    // Valued query auto-reveals; Settings accordion holds error handling when opened.
    expect(screen.getByTestId('workflowStepConfigField-with.query')).toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigPrimaryFields')).toBeInTheDocument();
    expandSettingsAccordion();
    expect(screen.getByTestId('workflowStepConfigErrorHandlingSection')).toBeInTheDocument();
  });

  it('renders a plain form with no error handling when the step is ineligible', () => {
    renderPanel({
      stepType: 'if',
      initialFragment: 'name: branch\ntype: if\ncondition: "true"\n',
      connectors: [],
      isFallbackStep: false,
    });
    expect(screen.queryByTestId('workflowStepConfigConfiguration')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflowStepConfigAddOptionalField')).not.toBeInTheDocument();
    expandSettingsAccordion();
    expect(screen.queryByTestId('workflowStepConfigErrorHandlingSection')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigPanelSettings')).toBeInTheDocument();
  });

  describe('step condition (`if`) in Advanced', () => {
    const baseFragment = 'name: n\ntype: slack\nconnector-id: a\nwith:\n  message: hi\n';
    const lastFragment = (spy: jest.Mock) => spy.mock.calls[spy.mock.calls.length - 1][0] as string;

    it('sits above Error handling, with a Condition control', () => {
      renderPanel({ initialFragment: baseFragment });
      expandSettingsAccordion();
      const section = screen.getByTestId('workflowStepConfigConditionSection');
      expect(
        within(section).getByRole('heading', { name: 'Conditional execution' })
      ).toBeInTheDocument();
      expect(within(section).getByTestId('workflowStepConfigField-if')).toBeInTheDocument();
      expect(within(section).getByText('Condition')).toBeInTheDocument();
      const errorHandling = screen.getByTestId('workflowStepConfigErrorHandlingSection');
      expect(section.compareDocumentPosition(errorHandling)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('writes the condition as the step-level `if`, and removes the key when cleared', () => {
      const { onFragmentChange } = renderPanel({ initialFragment: baseFragment });
      expandSettingsAccordion();
      fireEvent.change(activateField('workflowStepConfigField-if'), {
        target: { value: 'steps.a.output.ok : true' },
      });
      const written = parseDocument(lastFragment(onFragmentChange));
      expect(written.get('if')).toBe('steps.a.output.ok : true');
      expect(written.getIn(['with', 'if'])).toBeUndefined();

      fireEvent.change(activateField('workflowStepConfigField-if'), { target: { value: '' } });
      expect(parseDocument(lastFragment(onFragmentChange)).has('if')).toBe(false);
    });

    it('writes a pick into the empty condition as a whole value', () => {
      const { onFragmentChange } = renderPanel({ initialFragment: baseFragment });
      expandSettingsAccordion();
      fireEvent.focusIn(activateField('workflowStepConfigField-if'));
      act(() => {
        insertIntoActiveDataReferenceTarget('{{ steps.a.output.ok }}');
      });
      expect(lastFragment(onFragmentChange)).toMatch(
        /\nif: ["']?\$\{\{ steps\.a\.output\.ok \}\}["']?/
      );
    });

    it('is not offered by the `if` step, which gates on its own condition', () => {
      renderPanel({
        stepType: 'if',
        initialFragment: 'name: branch\ntype: if\ncondition: "true"\n',
        connectors: [],
      });
      expandSettingsAccordion();
      expect(screen.queryByTestId('workflowStepConfigConditionSection')).not.toBeInTheDocument();
    });

    it('is offered next to the note when a step has no error handling', () => {
      renderPanel({ initialFragment: baseFragment, isFallbackStep: true });
      expandSettingsAccordion();
      expect(screen.getByTestId('workflowStepConfigConditionSection')).toBeInTheDocument();
      expect(
        screen.getByText('Error handling is not available for this step.')
      ).toBeInTheDocument();
    });
  });

  describe('step timeout in Advanced', () => {
    const baseFragment = 'name: n\ntype: slack\nconnector-id: a\nwith:\n  message: hi\n';
    const lastFragment = (spy: jest.Mock) => spy.mock.calls[spy.mock.calls.length - 1][0] as string;

    it('sits between the Condition and Error handling, with a Duration control', () => {
      renderPanel({ initialFragment: baseFragment });
      expandSettingsAccordion();
      const condition = screen.getByTestId('workflowStepConfigConditionSection');
      const timeout = screen.getByTestId('workflowStepConfigTimeoutSection');
      const errorHandling = screen.getByTestId('workflowStepConfigErrorHandlingSection');
      expect(within(timeout).getByRole('heading', { name: 'Timeout' })).toBeInTheDocument();
      expect(within(timeout).getByTestId('workflowStepConfigField-timeout')).toBeInTheDocument();
      expect(within(timeout).getByText('Duration')).toBeInTheDocument();
      expect(condition.compareDocumentPosition(timeout)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(timeout.compareDocumentPosition(errorHandling)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('writes the duration as the step-level `timeout`, and removes the key when cleared', () => {
      const { onFragmentChange } = renderPanel({ initialFragment: baseFragment });
      expandSettingsAccordion();
      fireEvent.change(activateField('workflowStepConfigField-timeout'), {
        target: { value: '30s' },
      });
      const written = parseDocument(lastFragment(onFragmentChange));
      expect(written.get('timeout')).toBe('30s');
      expect(written.getIn(['with', 'timeout'])).toBeUndefined();

      fireEvent.change(activateField('workflowStepConfigField-timeout'), { target: { value: '' } });
      expect(parseDocument(lastFragment(onFragmentChange)).has('timeout')).toBe(false);
    });

    it('reports a value that is not a duration once the field is left', () => {
      renderPanel({ initialFragment: baseFragment });
      expandSettingsAccordion();
      const input = activateField('workflowStepConfigField-timeout');
      fireEvent.change(input, { target: { value: '5 minutes' } });
      fireEvent.blur(input);
      expect(
        screen.getByText('Must be a duration (e.g. 30s or 1h30m) or a {{ }} template')
      ).toBeInTheDocument();
    });

    it('is a literal duration, with no picker, for a loop', () => {
      renderPanel({
        stepType: 'foreach',
        connectors: [],
        initialFragment:
          'name: loop\ntype: foreach\nforeach: "{{ x }}"\nsteps:\n  - name: a\n    type: console\n    with:\n      message: hi\n',
      });
      expandSettingsAccordion();
      const section = screen.getByTestId('workflowStepConfigTimeoutSection');
      expect(within(section).getByTestId('workflowStepConfigField-timeout')).toBeInTheDocument();
      expect(
        section.querySelector('[data-test-subj="workflowStepConfigDataReference"]')
      ).toBeNull();
    });

    it('is not offered by a step that takes none, which still gets the Condition', () => {
      renderPanel({
        stepType: 'wait',
        connectors: [],
        initialFragment: 'name: w\ntype: wait\nwith:\n  duration: 1s\n',
      });
      expandSettingsAccordion();
      expect(screen.queryByTestId('workflowStepConfigTimeoutSection')).not.toBeInTheDocument();
      expect(screen.getByTestId('workflowStepConfigConditionSection')).toBeInTheDocument();
    });

    it('is not offered, nor are the Condition and Error handling, for a step inside a parallel branch', () => {
      const definition = {
        version: '1',
        name: 'demo',
        enabled: true,
        triggers: [{ type: 'manual' }],
        steps: [
          {
            name: 'fan',
            type: 'parallel',
            branches: [
              { name: 'a', steps: [{ name: 'n', type: 'slack', 'connector-id': 'a', with: {} }] },
              { name: 'b', steps: [{ name: 'other', type: 'console', with: { message: 'x' } }] },
            ],
          },
        ],
      } as unknown as WorkflowYaml;
      renderPanel({ initialFragment: baseFragment, workflowDefinition: definition });
      expandSettingsAccordion();
      expect(screen.queryByTestId('workflowStepConfigTimeoutSection')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowStepConfigConditionSection')).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('workflowStepConfigErrorHandlingSection')
      ).not.toBeInTheDocument();
    });
  });

  describe('step max-step-size in Advanced', () => {
    const baseFragment = 'name: n\ntype: slack\nconnector-id: a\nwith:\n  message: hi\n';
    const lastFragment = (spy: jest.Mock) => spy.mock.calls[spy.mock.calls.length - 1][0] as string;

    it('sits between the Timeout and Error handling, with a Size control', () => {
      renderPanel({ initialFragment: baseFragment });
      expandSettingsAccordion();
      const timeout = screen.getByTestId('workflowStepConfigTimeoutSection');
      const size = screen.getByTestId('workflowStepConfigMaxStepSizeSection');
      const errorHandling = screen.getByTestId('workflowStepConfigErrorHandlingSection');
      expect(within(size).getByRole('heading', { name: 'Maximum step size' })).toBeInTheDocument();
      expect(within(size).getByTestId('workflowStepConfigField-max-step-size')).toBeInTheDocument();
      expect(timeout.compareDocumentPosition(size)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(size.compareDocumentPosition(errorHandling)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('writes the size as the step-level `max-step-size`, and removes the key when cleared', () => {
      const { onFragmentChange } = renderPanel({ initialFragment: baseFragment });
      expandSettingsAccordion();
      fireEvent.change(activateField('workflowStepConfigField-max-step-size'), {
        target: { value: '10mb' },
      });
      const written = parseDocument(lastFragment(onFragmentChange));
      expect(written.get('max-step-size')).toBe('10mb');
      expect(written.getIn(['with', 'max-step-size'])).toBeUndefined();

      fireEvent.change(activateField('workflowStepConfigField-max-step-size'), {
        target: { value: '' },
      });
      expect(parseDocument(lastFragment(onFragmentChange)).has('max-step-size')).toBe(false);
    });

    it('reports a value that is not a size once the field is left', () => {
      renderPanel({ initialFragment: baseFragment });
      expandSettingsAccordion();
      const input = activateField('workflowStepConfigField-max-step-size');
      fireEvent.change(input, { target: { value: '10xx' } });
      fireEvent.blur(input);
      expect(screen.getByText('Must be a size, e.g. 10mb or 1gb')).toBeInTheDocument();
    });

    it('is offered by a step that takes no timeout', () => {
      renderPanel({
        stepType: 'wait',
        connectors: [],
        initialFragment: 'name: w\ntype: wait\nwith:\n  duration: 1s\n',
      });
      expandSettingsAccordion();
      expect(screen.queryByTestId('workflowStepConfigTimeoutSection')).not.toBeInTheDocument();
      expect(screen.getByTestId('workflowStepConfigMaxStepSizeSection')).toBeInTheDocument();
    });

    it('is still offered for a step inside a parallel branch, which takes no timeout or condition', () => {
      const definition = {
        version: '1',
        name: 'demo',
        enabled: true,
        triggers: [{ type: 'manual' }],
        steps: [
          {
            name: 'fan',
            type: 'parallel',
            branches: [
              { name: 'a', steps: [{ name: 'n', type: 'slack', 'connector-id': 'a', with: {} }] },
              { name: 'b', steps: [{ name: 'other', type: 'console', with: { message: 'x' } }] },
            ],
          },
        ],
      } as unknown as WorkflowYaml;
      renderPanel({ initialFragment: baseFragment, workflowDefinition: definition });
      expandSettingsAccordion();
      expect(screen.queryByTestId('workflowStepConfigTimeoutSection')).not.toBeInTheDocument();
      expect(screen.getByTestId('workflowStepConfigMaxStepSizeSection')).toBeInTheDocument();
    });
  });

  describe('error handling for loops', () => {
    const body = 'steps:\n  - name: a\n    type: console\n    with:\n      message: hi\n';
    const loopFragments = {
      foreach: `name: loop\ntype: foreach\nforeach: "{{ x }}"\n${body}`,
      while: `name: loop\ntype: while\ncondition: "x"\n${body}`,
    };

    it.each(['foreach', 'while'] as const)(
      'offers retry and continue on a %s, worded for the whole loop',
      (stepType) => {
        renderPanel({ stepType, connectors: [], initialFragment: loopFragments[stepType] });
        expandSettingsAccordion();
        const section = screen.getByTestId('workflowStepConfigErrorHandlingSection');
        expect(within(section).getByTestId('workflowStepConfigErrorRetry')).toBeInTheDocument();
        expect(within(section).getByTestId('workflowStepConfigErrorContinue')).toBeInTheDocument();
        expect(
          within(section).getByText('Re-run the whole loop automatically when it fails')
        ).toBeInTheDocument();
        expect(within(section).getByText(/A failing iteration stops the loop/)).toBeInTheDocument();
        expect(
          screen.queryByText('Error handling is not available for this step.')
        ).not.toBeInTheDocument();
      }
    );

    it('writes continue as the loop step-level on-failure, not an iteration one', () => {
      const { onFragmentChange } = renderPanel({
        stepType: 'foreach',
        connectors: [],
        initialFragment: loopFragments.foreach,
      });
      expandSettingsAccordion();
      fireEvent.click(screen.getByTestId('workflowStepConfigErrorContinue'));
      const written = parseDocument(
        onFragmentChange.mock.calls[onFragmentChange.mock.calls.length - 1][0] as string
      ).toJS() as Record<string, unknown>;
      expect(written['on-failure']).toEqual({ continue: true });
      expect(written).not.toHaveProperty('iteration-on-failure');
    });

    it('keeps the plain wording for a step that is not a loop', () => {
      renderPanel({
        initialFragment: 'name: n\ntype: slack\nconnector-id: a\nwith:\n  message: hi\n',
      });
      expandSettingsAccordion();
      expect(screen.getByText('Re-run this step automatically when it fails')).toBeInTheDocument();
    });

    it('still says error handling is not available for an `if` step', () => {
      renderPanel({
        stepType: 'if',
        connectors: [],
        initialFragment: 'name: branch\ntype: if\ncondition: "true"\n',
      });
      expandSettingsAccordion();
      expect(
        screen.queryByTestId('workflowStepConfigErrorHandlingSection')
      ).not.toBeInTheDocument();
      expect(
        screen.getByText('Error handling is not available for this step.')
      ).toBeInTheDocument();
    });
  });

  it('writes retry and continue through on-failure and clears keys when toggled off', () => {
    renderPanel({
      initialFragment: 'name: n\ntype: slack\nconnector-id: a\nwith:\n  message: hi\n',
    });
    expandSettingsAccordion();
    fireEvent.click(screen.getByTestId('workflowStepConfigErrorRetry'));
    fireEvent.click(screen.getByTestId('workflowStepConfigErrorContinue'));
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelView-yaml'));
    const yaml = (screen.getByTestId('workflowStepConfigPanelYaml') as HTMLTextAreaElement).value;
    expect(yaml).toContain('on-failure:');
    expect(yaml).toContain('max-attempts: 3');
    expect(yaml).toContain('delay: 5s');
    expect(yaml).toContain('continue: true');

    fireEvent.click(screen.getByTestId('workflowStepConfigPanelView-form'));
    // Page-session remembers Settings stayed open across the YAML round-trip.
    fireEvent.click(screen.getByTestId('workflowStepConfigErrorRetry'));
    fireEvent.click(screen.getByTestId('workflowStepConfigErrorContinue'));
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelView-yaml'));
    const cleared = (screen.getByTestId('workflowStepConfigPanelYaml') as HTMLTextAreaElement)
      .value;
    expect(cleared).not.toContain('on-failure');
  });

  it('hides Error handling for fallback steps', () => {
    const { unmount } = render(
      <Provider store={createMockStore()}>
        <I18nProvider>
          <StepConfigPanel
            registry={emptyWorkflowContextRegistry}
            mode="edit"
            stepType="slack"
            initialFragment={'name: n\ntype: slack\nconnector-id: a\nwith:\n  message: hi\n'}
            connectors={connectors}
            onClose={jest.fn()}
            onRevert={jest.fn()}
            isFallbackStep
          />
        </I18nProvider>
      </Provider>
    );
    expandSettingsAccordion();
    expect(screen.queryByTestId('workflowStepConfigErrorHandlingSection')).not.toBeInTheDocument();
    // No controls, so no subsection title above the "not available" sentence.
    expect(screen.queryByRole('heading', { name: 'Error handling' })).not.toBeInTheDocument();
    expect(screen.getByText('Error handling is not available for this step.')).toBeInTheDocument();
    unmount();

    renderPanel({
      initialFragment: 'name: n\ntype: slack\nconnector-id: a\nwith:\n  message: hi\n',
    });
    expandSettingsAccordion();
    expect(screen.getByTestId('workflowStepConfigErrorHandlingSection')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowStepConfigErrorFallback')).not.toBeInTheDocument();
  });

  it('round-trips Form → YAML preserving comments, unknown keys and Liquid; live-applies via onFragmentChange', () => {
    const { onFragmentChange } = renderPanel();
    fireEvent.change(activateField('workflowStepConfigField-with.message'), {
      target: { value: 'Changed {{ inputs.user }}' },
    });
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelView-yaml'));
    const yaml = (screen.getByTestId('workflowStepConfigPanelYaml') as HTMLTextAreaElement).value;
    expect(yaml).toContain('# step comment');
    expect(yaml).toContain('x-owner: team-a');
    expect(yaml).toContain('# trailing comment');
    expect(yaml).toContain('Changed {{ inputs.user }}');
    expect(yaml).toContain('connector-id: abc');

    // No Done button — every draft change live-applies through onFragmentChange.
    expect(onFragmentChange).toHaveBeenLastCalledWith(yaml);
  });

  it('shows values the form cannot represent as read-only "Defined in YAML"', () => {
    renderPanel({
      initialFragment:
        'name: n\ntype: slack\nconnector-id: a\nwith:\n  message:\n    nested: true\n',
    });
    expect(screen.getByTestId('workflowStepConfigField-with.message-readonly')).toHaveAttribute(
      'readonly'
    );
    expect(screen.getByText('Defined in YAML')).toBeInTheDocument();
  });

  it('validates on blur; incomplete/misconfigured edits still live-apply (no Done gate)', () => {
    // A step just inserted waits for blur; an existing one is flagged on open (see
    // 'empty required fields').
    const { onFragmentChange } = renderPanel({
      mode: 'insert',
      initialFragment: 'name: n\ntype: slack\nconnector-id: abc\nwith: {}\n',
    });
    const messageField = () => screen.getByTestId('workflowStepConfigField-with.message');
    expect(messageField()).not.toHaveAttribute('aria-invalid', 'true');

    // Mid-typing an empty required field does not accuse, and still live-applies
    // (incomplete state is apply-able — the canvas badge reflects it).
    fireEvent.change(activateField('workflowStepConfigField-with.message'), {
      target: { value: '' },
    });
    expect(screen.queryByText('Message is required')).not.toBeInTheDocument();
    expect(onFragmentChange).toHaveBeenCalled();

    // Leaving the field (the editor unmounts back to the read view) accuses.
    fireEvent.blur(messageField());
    expect(messageField()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Message is required')).toBeInTheDocument();

    // Fast forgiveness once already invalid.
    fireEvent.change(activateField('workflowStepConfigField-with.message'), {
      target: { value: 'hello' },
    });
    expect(screen.queryByText('Message is required')).not.toBeInTheDocument();

    // Misconfigured values (e.g. unclosed template) still live-apply — the
    // canvas badge reflects them; the panel never gates on advisory errors.
    fireEvent.change(activateField('workflowStepConfigField-with.message'), {
      target: { value: 'Hi {{ inputs.x' },
    });
    expect(onFragmentChange).toHaveBeenLastCalledWith(expect.stringContaining('Hi {{ inputs.x'));
  });

  it('renders compact boolean rows with label and switch on one line', () => {
    const boolConnectors: ConnectorContractUnion[] = [
      {
        type: 'toggle',
        hasConnectorId: false,
        paramsSchema: z.object({
          debug: z.boolean().optional().describe('Include debug output'),
        }),
        outputSchema: z.unknown(),
        summary: 'Toggle',
        description: null,
      } as unknown as ConnectorContractUnion,
    ];
    renderPanel({
      stepType: 'toggle',
      connectors: boolConnectors,
      initialFragment: 'name: t\ntype: toggle\nwith:\n  debug: true\n',
    });
    // Valued optional boolean auto-reveals.
    const switchEl = screen.getByTestId('workflowStepConfigField-with.debug');
    const row = screen.getByTestId('workflowStepConfigField-with.debug-row');
    expect(row).toContainElement(switchEl);
    expect(row).toHaveTextContent('Debug');
    // Auto-revealed optionals keep Optional + a hover/focus ✕ remove control.
    expect(row).toHaveTextContent('Optional');
    expect(screen.getByTestId('workflowStepConfigRemoveOptional-with.debug')).toBeInTheDocument();
    expect(row).toHaveTextContent('Include debug output');
    // Switch is not alone on a stacked field row — label is associated via htmlFor.
    expect(switchEl).toHaveAttribute('id');
    const label = row.querySelector(`label[for="${switchEl.getAttribute('id')}"]`);
    expect(label).not.toBeNull();
  });

  it('names the path and the kind of every field row, and the value a dropdown holds', () => {
    renderPanel({
      stepType: 'kinds',
      connectors: [
        {
          type: 'kinds',
          hasConnectorId: false,
          paramsSchema: z.object({
            message: z.string(),
            count: z.number().optional(),
            debug: z.boolean().optional(),
            level: z.enum(['info', 'warn']).optional(),
            labels: z.record(z.string(), z.string()).optional(),
          }),
          outputSchema: z.unknown(),
          summary: 'Kinds',
          description: null,
        } as unknown as ConnectorContractUnion,
      ],
      initialFragment:
        'name: k\ntype: kinds\nwith:\n  message: hi\n  count: 2\n  debug: true\n  level: warn\n  labels:\n    a: b\n',
    });
    const row = (path: string) => document.querySelector(`[data-field-path="${path}"]`);

    expect(row('with.message')).toHaveAttribute('data-field-kind', 'text');
    expect(row('with.count')).toHaveAttribute('data-field-kind', 'number');
    expect(row('with.debug')).toHaveAttribute('data-field-kind', 'boolean');
    expect(row('with.level')).toHaveAttribute('data-field-kind', 'select');
    expect(row('with.labels')).toHaveAttribute('data-field-kind', 'key-value');
    expect(row('with.level')).toHaveAttribute('data-field-value', 'warn');
    expect(row('with.message')).not.toHaveAttribute('data-field-value');
  });

  it('removing an optional field does not throw when the step has no `with` map yet', () => {
    // Regression test: a step whose only fields are optional (e.g.
    // elasticsearch.bulk before its required `operations` was correctly
    // surfaced) starts with no `with:` key at all. Add-then-remove used to
    // call yaml's `deleteIn(['with', key])`, which throws on a missing `with`
    // instead of treating it as a no-op (unlike `setIn`).
    const optionalOnlyConnectors: ConnectorContractUnion[] = [
      {
        type: 'listish',
        hasConnectorId: false,
        paramsSchema: z.object({
          pipeline: z.string().optional(),
        }),
        outputSchema: z.unknown(),
        summary: 'Listish',
        description: null,
      } as unknown as ConnectorContractUnion,
    ];
    const { onFragmentChange } = renderPanel({
      stepType: 'listish',
      connectors: optionalOnlyConnectors,
      initialFragment: 'name: t\ntype: listish\n',
    });
    fireEvent.click(screen.getByTestId('workflowStepConfigAddOptionalField'));
    fireEvent.click(screen.getByTestId('workflowStepConfigAddOptionalOption-with.pipeline'));
    expect(screen.getByTestId('workflowStepConfigField-with.pipeline')).toBeInTheDocument();
    expect(() => {
      fireEvent.click(screen.getByTestId('workflowStepConfigRemoveOptional-with.pipeline'));
    }).not.toThrow();
    expect(screen.queryByTestId('workflowStepConfigField-with.pipeline')).not.toBeInTheDocument();
    for (const call of onFragmentChange.mock.calls) {
      expect(call[0] as string).not.toContain('with:');
    }
  });

  it('closes immediately from the header after editing via the YAML view (valid draft, no Done needed)', () => {
    const { onClose } = renderPanel();
    expect(screen.getByTestId('workflowStepConfigPanelTabs')).toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigPanelAccordion-inputs')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelView-yaml'));
    expect(screen.queryByTestId('workflowStepConfigPanelAccordion-inputs')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigPanelTabs')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('workflowStepConfigPanelYaml'), {
      target: { value: 'name: renamed\ntype: slack\nconnector-id: abc\nwith:\n  message: yo\n' },
    });
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelView-form'));
    expect(screen.getByTestId('workflowStepConfigPanelAccordion-inputs')).toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigPanelTitle')).toHaveTextContent('renamed');
    expect(activateField('workflowStepConfigField-with.message')).toHaveValue('yo');
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelClose'));
    // The draft is valid — already live in the YAML via onFragmentChange — so
    // ✕ just closes; nothing to discard.
    expect(screen.queryByTestId('workflowStepConfigPanelDiscardModal')).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows Remove node in insert mode and Reset node (disabled until dirty) in edit mode', () => {
    const { onRevert, unmount } = renderPanel({ mode: 'insert', actionLabel: 'Slack Message' });
    expect(screen.queryByTestId('workflowStepConfigPanelResetNode')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelRemoveNode'));
    expect(onRevert).toHaveBeenCalledTimes(1);
    unmount();

    const { onRevert: onRevertEdit } = renderPanel();
    expect(screen.queryByTestId('workflowStepConfigPanelRemoveNode')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflowStepConfigPanelResetNode')).toBeDisabled();
    fireEvent.change(activateField('workflowStepConfigField-with.message'), {
      target: { value: 'Edited locally' },
    });
    expect(screen.getByTestId('workflowStepConfigPanelResetNode')).toBeEnabled();
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelResetNode'));
    expect(onRevertEdit).toHaveBeenCalledTimes(1);
  });

  it('closing an invalid draft prompts to discard; Keep editing preserves it', () => {
    const { onClose } = renderPanel();
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelView-yaml'));
    fireEvent.change(screen.getByTestId('workflowStepConfigPanelYaml'), {
      // Malformed indentation — not valid YAML.
      target: { value: 'name: n\n  type: slack\n' },
    });
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelClose'));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('workflowStepConfigPanelDiscardModal')).toBeInTheDocument();
    expect(screen.getByText('Discard changes to this step?')).toBeInTheDocument();
    expect(
      screen.getByText(
        "This draft has errors and wasn't applied to the step. Closing now will discard it."
      )
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText('Keep editing'));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByTestId('workflowStepConfigPanelDiscardModal')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('workflowStepConfigPanelClose'));
    fireEvent.click(screen.getByText('Discard'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('wires the shared reference affordance on text and code fields, not name/switches/selects', () => {
    const requestConnectors: ConnectorContractUnion[] = [
      {
        type: 'kibana.request',
        hasConnectorId: false,
        paramsSchema: z.object({
          method: z.enum(['GET', 'POST']).optional(),
          path: z.string(),
          body: z.record(z.string(), z.unknown()).optional(),
          headers: z.record(z.string(), z.unknown()).optional(),
          query: z.record(z.string(), z.unknown()).optional(),
        }),
        outputSchema: z.unknown(),
        summary: 'Kibana Request',
        description: null,
      } as unknown as ConnectorContractUnion,
    ];
    render(
      <I18nProvider>
        <StepConfigPanel
          registry={emptyWorkflowContextRegistry}
          mode="edit"
          stepType="kibana.request"
          initialFragment={`name: req
type: kibana.request
with:
  method: GET
  path: /api/foo
  body:
    ok: true
  headers:
    x: "1"
`}
          connectors={requestConnectors}
          onClose={jest.fn()}
          onRevert={jest.fn()}
        />
      </I18nProvider>
    );

    // Body + Headers are code fields in Required; each gets an @ control.
    const bodyRow = screen
      .getByTestId('workflowStepConfigField-with.body')
      .closest('.workflowStepConfigFieldRow') as HTMLElement;
    const headersRow = screen
      .getByTestId('workflowStepConfigField-with.headers')
      .closest('.workflowStepConfigFieldRow') as HTMLElement;
    expect(within(bodyRow).getByTestId('workflowStepConfigDataReference')).toBeInTheDocument();
    expect(within(headersRow).getByTestId('workflowStepConfigDataReference')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('workflowStepConfigAddOptionalField'));
    fireEvent.click(screen.getByTestId('workflowStepConfigAddOptionalOption-with.query'));
    const queryRow = screen
      .getByTestId('workflowStepConfigField-with.query')
      .closest('.workflowStepConfigFieldRow') as HTMLElement;
    expect(within(queryRow).getByTestId('workflowStepConfigDataReference')).toBeInTheDocument();

    // Select (method) has no affordance.
    const method = screen.getByTestId('workflowStepConfigField-with.method');
    expect(
      method.querySelector?.('[data-test-subj="workflowStepConfigDataReference"]')
    ).toBeFalsy();
    expect(
      method
        .closest('.workflowStepConfigFieldRow')
        ?.querySelector('[data-test-subj="workflowStepConfigDataReference"]')
    ).toBeNull();

    // Step name editor ignores reference triggers.
    fireEvent.click(screen.getByTestId('workflowStepConfigPanelEditName'));
    const nameInput = screen.getByTestId('workflowStepConfigPanelNameInput');
    expect(
      nameInput.closest('div')?.querySelector('[data-test-subj="workflowStepConfigDataReference"]')
    ).toBeNull();
    fireEvent.change(nameInput, { target: { value: 'req@' } });
    expect(screen.queryByTestId('workflowDataReferenceSearch')).not.toBeInTheDocument();
  });

  it('shows an empty state when the step has no form fields', () => {
    const bareConnectors: ConnectorContractUnion[] = [
      {
        type: 'noop.action',
        hasConnectorId: false,
        paramsSchema: z.object({}),
        outputSchema: z.unknown(),
        summary: 'Noop',
        description: null,
      } as unknown as ConnectorContractUnion,
    ];
    renderPanel({
      stepType: 'noop.action',
      connectors: bareConnectors,
      initialFragment: 'name: n\ntype: noop.action\n',
    });
    expect(screen.getByTestId('workflowStepConfigPanelEmpty')).toHaveTextContent(
      'No configuration needed'
    );
  });

  it('shows a YAML fallback empty state when the step type has no schema', () => {
    renderPanel({
      stepType: 'unknown.missing',
      connectors: [],
      initialFragment: 'name: n\ntype: unknown.missing\n',
    });
    expect(screen.getByTestId('workflowStepConfigPanelEmpty')).toHaveTextContent(
      'Form unavailable'
    );
  });

  it('resolves createCaseDefaultSpace alias fields in the form', () => {
    const kibanaConnectors: ConnectorContractUnion[] = [
      {
        type: 'kibana.createCase',
        hasConnectorId: false,
        paramsSchema: z.object({
          title: z.string(),
          description: z.string().optional(),
        }),
        outputSchema: z.unknown(),
        summary: 'Create a case',
        description: null,
      } as unknown as ConnectorContractUnion,
    ];
    renderPanel({
      stepType: 'kibana.createCaseDefaultSpace',
      connectors: kibanaConnectors,
      initialFragment: 'name: createCase\ntype: kibana.createCaseDefaultSpace\nwith:\n  title: t\n',
    });
    expect(screen.getByTestId('workflowStepConfigField-with.title')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowStepConfigPanelEmpty')).not.toBeInTheDocument();
  });

  describe('the reference dropdown of a Slack message body', () => {
    const typeInMessage = (...texts: string[]) => {
      const message = activateField('workflowStepConfigField-with.message') as HTMLTextAreaElement;
      texts.forEach((value) =>
        fireEvent.change(message, {
          target: { value, selectionStart: value.length, selectionEnd: value.length },
        })
      );
      return message;
    };

    it('has an insert control', () => {
      renderPanel();
      const message = activateField('workflowStepConfigField-with.message');
      const affordance = message
        .closest('.workflowStepConfigFieldRow')
        ?.querySelector('[data-test-subj="workflowStepConfigDataReference"]');
      expect(affordance).not.toBeNull();
      expect(affordance).toBeEnabled();
    });

    it('opens under a typed {{ without a search box, and the field keeps what was typed', () => {
      renderPanel({
        initialFragment: 'name: n\ntype: slack\nconnector-id: abc\nwith:\n  message: "Hi "\n',
      });

      const message = typeInMessage('Hi {', 'Hi {{', 'Hi {{ ');

      expect(screen.getByTestId('workflowDataReferenceTypeahead')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowDataReferenceSearch')).not.toBeInTheDocument();
      expect(message).toHaveValue('Hi {{ ');
    });

    it('does not open under a typed @', () => {
      renderPanel({
        initialFragment: 'name: n\ntype: slack\nconnector-id: abc\nwith:\n  message: "Hi "\n',
      });

      typeInMessage('Hi @');

      expect(screen.queryByTestId('workflowDataReferenceTypeahead')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowDataReferenceSearch')).not.toBeInTheDocument();
    });

    it('does not open again when the text is deleted back to {{', () => {
      renderPanel({
        initialFragment: 'name: n\ntype: slack\nconnector-id: abc\nwith:\n  message: "{{a"\n',
      });

      typeInMessage('{{');

      expect(screen.queryByTestId('workflowDataReferenceTypeahead')).not.toBeInTheDocument();
    });
  });

  it('lets ES|QL query fields accept Liquid references without JSON parsing', () => {
    const esqlConnectors: ConnectorContractUnion[] = [
      {
        type: 'elasticsearch.esql.query',
        hasConnectorId: false,
        paramsSchema: z.object({
          query: z.string().min(1),
        }),
        outputSchema: z.unknown(),
        summary: 'Run an ES|QL query',
        description: null,
      } as unknown as ConnectorContractUnion,
    ];
    const onFragmentChange = jest.fn();
    render(
      <I18nProvider>
        <StepConfigPanel
          registry={emptyWorkflowContextRegistry}
          mode="edit"
          stepType="elasticsearch.esql.query"
          initialFragment={`name: run_esql
type: elasticsearch.esql.query
with:
  query: "FROM logs"
`}
          connectors={esqlConnectors}
          onClose={jest.fn()}
          onRevert={jest.fn()}
          onFragmentChange={onFragmentChange}
        />
      </I18nProvider>
    );

    const query = screen.getByTestId('workflowStepConfigField-with.query');
    expect(query).toHaveAttribute('data-language', 'esql');
    expect(
      query.querySelector('[data-test-subj="workflowStepConfigDataReference"]')
    ).not.toBeNull();
    // TODO: ES|QL stays specialized — no expanded field editor.
    expect(
      query.querySelector('[data-test-subj="workflowStepConfigDataReferenceExpand"]')
    ).toBeNull();

    const editor = within(query).getByTestId('mocked-code-editor') as HTMLTextAreaElement;
    fireEvent.change(editor, {
      target: {
        value: 'FROM logs | WHERE host == "{{ steps.prev.output }}"',
      },
    });

    // Live-applies via onFragmentChange — no Done button.
    expect(onFragmentChange).toHaveBeenCalled();
    const saved = onFragmentChange.mock.calls[onFragmentChange.mock.calls.length - 1][0] as string;
    expect(saved).toContain('{{ steps.prev.output }}');
    expect(saved).not.toMatch(/Must be valid JSON/);
  });

  describe('a JSON + Liquid source (data.parseJson)', () => {
    const parseJsonConnectors: ConnectorContractUnion[] = [
      {
        type: 'data.parseJson',
        hasConnectorId: false,
        paramsSchema: z.object({}),
        configSchema: z.object({
          source: z.unknown().meta({ workflowForm: { language: 'json-liquid', advanced: false } }),
        }),
        outputSchema: z.unknown(),
        summary: 'Parse JSON',
        description: null,
      } as unknown as ConnectorContractUnion,
    ];
    const definition = {
      version: '1',
      name: 'demo',
      enabled: true,
      triggers: [{ type: 'manual' }],
      consts: { tags: ['a', 'b'] },
      steps: [{ name: 'parse', type: 'data.parseJson', source: '' }],
    } as unknown as WorkflowYaml;

    const renderParseJson = (source: string) => {
      const onFragmentChange = jest.fn();
      render(
        <I18nProvider>
          <StepConfigPanel
            registry={emptyWorkflowContextRegistry}
            mode="edit"
            stepType="data.parseJson"
            initialFragment={`name: parse\ntype: data.parseJson\nsource: ${JSON.stringify(
              source
            )}\n`}
            connectors={parseJsonConnectors}
            workflowDefinition={definition}
            onClose={jest.fn()}
            onRevert={jest.fn()}
            onFragmentChange={onFragmentChange}
          />
        </I18nProvider>
      );
      const lastSource = () =>
        parseDocument(
          onFragmentChange.mock.calls[onFragmentChange.mock.calls.length - 1][0] as string
        ).get('source');
      return { lastSource };
    };

    it('is an inline JSON + Liquid editor in Configuration, with a picker and an expand control', () => {
      renderParseJson('');
      const field = screen.getByTestId('workflowStepConfigField-source');
      expect(field).toHaveAttribute('data-language', 'json-liquid');
      expect(within(field).getByTestId('mocked-code-editor')).toHaveAttribute(
        'data-language',
        'workflows-json-liquid'
      );
      expect(
        field.querySelector('[data-test-subj="workflowStepConfigDataReference"]')
      ).not.toBeNull();
      expect(
        field.querySelector('[data-test-subj="workflowStepConfigDataReferenceExpand"]')
      ).not.toBeNull();
    });

    it('keeps JSON with Liquid in it as the exact string, without a JSON parse error', () => {
      const { lastSource } = renderParseJson('');
      const text = '{"id": {{ inputs.id }}, "name": "{{ steps.build.output.name }}"}';
      fireEvent.change(
        within(screen.getByTestId('workflowStepConfigField-source')).getByTestId(
          'mocked-code-editor'
        ),
        { target: { value: text } }
      );
      expect(lastSource()).toBe(text);
      expect(screen.queryByText('Must be valid JSON')).not.toBeInTheDocument();
    });

    it('reports JSON that is broken once the variables are filled in', () => {
      renderParseJson('');
      const editor = within(screen.getByTestId('workflowStepConfigField-source')).getByTestId(
        'mocked-code-editor'
      );
      fireEvent.change(editor, { target: { value: '{"a": }' } });
      fireEvent.blur(editor);
      expect(screen.getByText('Must be valid JSON (ignoring variables)')).toBeInTheDocument();
    });

    it('shows a structured value written as a map in YAML as JSON text', () => {
      const onFragmentChange = jest.fn();
      render(
        <I18nProvider>
          <StepConfigPanel
            registry={emptyWorkflowContextRegistry}
            mode="edit"
            stepType="data.parseJson"
            initialFragment={'name: parse\ntype: data.parseJson\nsource:\n  a: 1\n'}
            connectors={parseJsonConnectors}
            onClose={jest.fn()}
            onRevert={jest.fn()}
            onFragmentChange={onFragmentChange}
          />
        </I18nProvider>
      );
      expect(
        (
          within(screen.getByTestId('workflowStepConfigField-source')).getByTestId(
            'mocked-code-editor'
          ) as HTMLTextAreaElement
        ).value
      ).toBe(JSON.stringify({ a: 1 }, null, 2));
    });

    it('offers to insert a list in the middle of the text as JSON text', () => {
      const { lastSource } = renderParseJson('{"tags": {{ consts.tags }}}');
      expect(screen.getByTestId('workflowStepConfigField-source-containerCallout')).toBeVisible();
      fireEvent.click(screen.getByTestId('workflowStepConfigField-source-insertAsJson'));
      expect(lastSource()).toBe('{"tags": {{ consts.tags | json }}}');
    });

    it('does not warn about a list that is the whole value', () => {
      renderParseJson('${{ consts.tags }}');
      expect(
        screen.queryByTestId('workflowStepConfigField-source-containerCallout')
      ).not.toBeInTheDocument();
    });
  });

  it('opens the field-editor sub-flyout from ⤢ and writes through live', () => {
    const { onFragmentChange } = renderPanel();

    const messageRow = screen
      .getByTestId('workflowStepConfigField-with.message')
      .closest('.workflowStepConfigFieldRow');
    expect(messageRow).not.toBeNull();
    fireEvent.click(
      within(messageRow as HTMLElement).getByTestId('workflowStepConfigDataReferenceExpand')
    );

    expect(screen.getByTestId('workflowFieldEditorSubFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('workflowFieldEditorSubFlyoutTitle')).toHaveTextContent('Message');
    expect(screen.getByTestId('workflowDataReferenceCatalogTree')).toBeInTheDocument();

    const textarea = screen.getByTestId(
      'workflowFieldEditorSubFlyoutTextarea'
    ) as HTMLTextAreaElement;
    expect(textarea).toHaveValue('Hi {{ inputs.user }}');
    fireEvent.change(textarea, {
      target: { value: 'Hello {{ consts.name }}', selectionStart: 22, selectionEnd: 22 },
    });

    // Live write-through into the step working state (inline field stays in sync).
    expect(activateField('workflowStepConfigField-with.message')).toHaveValue(
      'Hello {{ consts.name }}'
    );

    fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyoutBack'));
    expect(screen.queryByTestId('workflowFieldEditorSubFlyout')).not.toBeInTheDocument();
    expect(activateField('workflowStepConfigField-with.message')).toHaveValue(
      'Hello {{ consts.name }}'
    );

    // Live-applied via onFragmentChange as it was typed — no Done button.
    expect(onFragmentChange).toHaveBeenCalled();
    const last = onFragmentChange.mock.calls[onFragmentChange.mock.calls.length - 1][0] as string;
    expect(last).toContain('Hello {{ consts.name }}');
  });

  it('shows expand on templatable text/code fields and keeps it off booleans/selects', () => {
    renderPanel();
    const messageRow = screen
      .getByTestId('workflowStepConfigField-with.message')
      .closest('.workflowStepConfigFieldRow') as HTMLElement;
    expect(
      within(messageRow).getByTestId('workflowStepConfigDataReferenceExpand')
    ).toBeInTheDocument();

    // connector-id is picked from a list (Fixed | Data), so like a select it has no expand control
    const connectorRow = screen
      .getByTestId('workflowStepConfigField-connector-id')
      .closest('.workflowStepConfigFieldRow') as HTMLElement;
    expect(
      within(connectorRow).queryByTestId('workflowStepConfigDataReferenceExpand')
    ).not.toBeInTheDocument();
  });

  it('renders JSON code Inputs as a single-line field with collapsed display; expand keeps formatting', () => {
    const requestConnectors: ConnectorContractUnion[] = [
      {
        type: 'kibana.request',
        hasConnectorId: false,
        paramsSchema: z.object({
          method: z.enum(['GET', 'POST']),
          path: z.string(),
          body: z.record(z.string(), z.unknown()),
        }),
        outputSchema: z.unknown(),
        summary: 'HTTP Request',
        description: null,
      } as unknown as ConnectorContractUnion,
    ];
    const { onFragmentChange } = renderPanel({
      stepType: 'kibana.request',
      connectors: requestConnectors,
      initialFragment: `name: req
type: kibana.request
with:
  method: GET
  path: /api/foo
  body:
    fields: null
    id: none
`,
    });

    const body = screen.getByTestId('workflowStepConfigField-with.body');
    expect(body).toHaveAttribute('data-language', 'json');
    // Pretty JSON shown on a single line, compact, so the strings in it stay as they are.
    expect(body).toHaveTextContent('{"fields":null,"id":"none"}');
    expect(activateField('workflowStepConfigField-with.body')).toHaveValue(
      '{"fields":null,"id":"none"}'
    );

    fireEvent.click(
      within(body.closest('.workflowStepConfigFieldRow') as HTMLElement).getByTestId(
        'workflowStepConfigDataReferenceExpand'
      )
    );
    // Expand shows the stored (pretty) value, not the collapsed display string.
    expect(screen.getByTestId('workflowFieldEditorSubFlyoutTextarea')).toHaveValue(
      '{\n  "fields": null,\n  "id": "none"\n}'
    );

    fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyoutBack'));
    // Live-applied via onFragmentChange — no Done button.
    const saved = onFragmentChange.mock.calls[onFragmentChange.mock.calls.length - 1][0] as string;
    // Document keeps structured YAML — display collapse must not flatten the source.
    expect(saved).toMatch(/body:\n\s+fields: null\n\s+id: none/);
  });

  describe('Fixed | Data switch', () => {
    const switchConnectors: ConnectorContractUnion[] = [
      {
        type: 'switchy',
        hasConnectorId: false,
        paramsSchema: z.object({
          retries: z.number().optional(),
          debug: z.boolean().optional(),
          method: z.enum(['GET', 'POST']).optional(),
        }),
        outputSchema: z.unknown(),
        summary: 'Switchy',
        description: null,
      } as unknown as ConnectorContractUnion,
    ];
    const renderSwitchy = (fragment: string) =>
      renderPanel({ stepType: 'switchy', connectors: switchConnectors, initialFragment: fragment });
    const savedFragments = (spy: jest.Mock) =>
      spy.mock.calls.map(([fragment]) => fragment as string);

    it('writes the value form when a number takes data, and clears it going back to Fixed', () => {
      const { onFragmentChange } = renderSwitchy('name: s\ntype: switchy\nwith:\n  retries: 3\n');
      expect(screen.getByTestId('workflowStepConfigField-with.retries')).toHaveValue(3);

      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.retries-source-data'));
      const box = screen.getByTestId('workflowStepConfigField-with.retries');
      // A number kept from Fixed is not text: the box starts empty.
      expect(box).toHaveTextContent('Type { to insert data');
      // Switching alone never rewrites the YAML.
      expect(savedFragments(onFragmentChange).every((f) => /retries: 3/.test(f))).toBe(true);

      fireEvent.focusIn(screen.getByTestId('workflowStepConfigField-with.retries-pick'));
      act(() => {
        insertIntoActiveDataReferenceTarget('{{ consts.limit }}');
      });
      const picked = savedFragments(onFragmentChange).pop();
      expect(picked).toMatch(/retries: ["']?\$\{\{ consts\.limit \}\}["']?/);
      expect(
        within(screen.getByTestId('workflowStepConfigField-with.retries')).getByTestId(
          'workflowReferenceChip'
        )
      ).toHaveTextContent('consts.limit');

      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.retries-source-fixed'));
      expect(savedFragments(onFragmentChange).pop()).not.toMatch(/retries/);
    });

    it('never writes typed text into a number on Data: it stays a draft, and Fixed keeps the number', () => {
      const { onFragmentChange, onClose } = renderSwitchy(
        'name: s\ntype: switchy\nwith:\n  retries: 3\n'
      );
      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.retries-source-data'));
      const box = () => screen.getByTestId('workflowStepConfigField-with.retries');
      fireEvent.focusIn(box());
      fireEvent.change(box(), { target: { value: 'abc' } });
      fireEvent.change(box(), { target: { value: '{{ consts.limit' } });
      fireEvent.blur(box());

      expect(savedFragments(onFragmentChange).every((f) => /retries: 3/.test(f))).toBe(true);
      expect(screen.getByText('Must be a reference to data.')).toBeInTheDocument();

      // The draft is not saved, so closing asks first.
      fireEvent.click(screen.getByTestId('workflowStepConfigPanelClose'));
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText('Keep editing'));

      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.retries-source-fixed'));
      expect(screen.queryByText('Must be a reference to data.')).not.toBeInTheDocument();
      expect(screen.getByTestId('workflowStepConfigField-with.retries')).toHaveValue(3);
      expect(savedFragments(onFragmentChange).every((f) => /retries: 3/.test(f))).toBe(true);
    });

    it('never writes typed text into a yes/no on Data', () => {
      const { onFragmentChange } = renderSwitchy('name: s\ntype: switchy\nwith:\n  debug: true\n');
      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.debug-source-data'));
      fireEvent.focusIn(screen.getByTestId('workflowStepConfigField-with.debug'));
      fireEvent.change(screen.getByTestId('workflowStepConfigField-with.debug'), {
        target: { value: 'abc' },
      });

      expect(savedFragments(onFragmentChange).some((f) => /abc/.test(f))).toBe(false);
      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.debug-source-fixed'));
      expect(screen.getByTestId('workflowStepConfigField-with.debug')).toHaveAttribute(
        'aria-checked',
        'true'
      );
    });

    it('still takes any text in a dropdown on Data', () => {
      const { onFragmentChange } = renderSwitchy('name: s\ntype: switchy\nwith:\n  method: GET\n');
      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.method-source-data'));
      fireEvent.focusIn(screen.getByTestId('workflowStepConfigField-with.method'));
      fireEvent.change(screen.getByTestId('workflowStepConfigField-with.method'), {
        target: { value: 'custom' },
      });
      expect(savedFragments(onFragmentChange).pop()).toMatch(/method: custom/);
    });

    it('never writes an empty string when a yes/no field switches to Data', () => {
      const { onFragmentChange } = renderSwitchy('name: s\ntype: switchy\nwith:\n  debug: true\n');
      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.debug-source-data'));
      expect(savedFragments(onFragmentChange).some((f) => /debug: (""|'')/.test(f))).toBe(false);

      fireEvent.focusIn(screen.getByTestId('workflowStepConfigField-with.debug-pick'));
      act(() => {
        insertIntoActiveDataReferenceTarget('{{ consts.flag }}');
      });
      expect(savedFragments(onFragmentChange).pop()).toMatch(
        /debug: ["']?\$\{\{ consts\.flag \}\}["']?/
      );
    });

    it('flags a legacy text-form reference on a number and rewrites it on "Keep the type"', () => {
      const { onFragmentChange } = renderSwitchy(
        'name: s\ntype: switchy\nwith:\n  retries: "{{ consts.limit }}"\n'
      );
      expect(
        within(screen.getByTestId('workflowStepConfigField-with.retries')).getByTestId(
          'workflowReferenceChip'
        )
      ).toBeInTheDocument();
      expect(screen.getByTestId('workflowStepConfigField-with.retries-keepTypeHint')).toBeVisible();
      // A reference is never a "Must be a number" error.
      expect(screen.queryByText('Must be a number')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.retries-keepType'));
      expect(savedFragments(onFragmentChange).pop()).toMatch(
        /retries: ["']?\$\{\{ consts\.limit \}\}["']?/
      );
    });

    it('keeps a dropdown reference in the text form and offers no literal {{ }} option', () => {
      const { onFragmentChange } = renderSwitchy('name: s\ntype: switchy\nwith:\n  method: GET\n');
      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.method-source-data'));
      // The option kept from Fixed is shown, and a reference inserted goes where the caret is: start empty.
      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.method-clear'));
      fireEvent.focusIn(screen.getByTestId('workflowStepConfigField-with.method-pick'));
      act(() => {
        insertIntoActiveDataReferenceTarget('{{ inputs.method }}');
      });
      expect(savedFragments(onFragmentChange).pop()).toMatch(
        /method: ["']?\{\{ inputs\.method \}\}["']?/
      );
      // A text-form reference in a text field is correct, so it is not flagged.
      expect(
        within(screen.getByTestId('workflowStepConfigField-with.method')).getByTestId(
          'workflowReferenceChip'
        )
      ).toHaveAttribute('data-tone', 'neutral');
      expect(
        screen.queryByTestId('workflowStepConfigField-with.method-keepTypeHint')
      ).not.toBeInTheDocument();
    });

    describe('expanded editor from the Data side', () => {
      const openExpanded = (field: string) => {
        fireEvent.click(screen.getByTestId(`workflowStepConfigField-with.${field}-source-data`));
        fireEvent.click(screen.getByTestId(`workflowStepConfigField-with.${field}-expand`));
        return screen.getByTestId('workflowFieldEditorSubFlyoutTextarea') as HTMLTextAreaElement;
      };

      it('is offered on Data for numbers, yes/no and dropdowns, never on Fixed', () => {
        renderSwitchy(
          'name: s\ntype: switchy\nwith:\n  retries: 3\n  debug: true\n  method: GET\n'
        );
        for (const field of ['retries', 'debug', 'method']) {
          expect(
            screen.queryByTestId(`workflowStepConfigField-with.${field}-expand`)
          ).not.toBeInTheDocument();
          fireEvent.click(screen.getByTestId(`workflowStepConfigField-with.${field}-source-data`));
          expect(
            screen.getByTestId(`workflowStepConfigField-with.${field}-expand`)
          ).toBeInTheDocument();
        }
      });

      it('shows the reference and writes a changed one in the value form for a number', () => {
        const { onFragmentChange } = renderSwitchy(
          'name: s\ntype: switchy\nwith:\n  retries: ${{ consts.limit }}\n'
        );
        fireEvent.click(screen.getByTestId('workflowStepConfigField-with.retries-expand'));
        const textarea = screen.getByTestId(
          'workflowFieldEditorSubFlyoutTextarea'
        ) as HTMLTextAreaElement;
        expect(screen.getByTestId('workflowFieldEditorSubFlyoutTitle')).toHaveTextContent(
          'Retries'
        );
        expect(textarea).toHaveValue('${{ consts.limit }}');

        fireEvent.change(textarea, { target: { value: '${{ consts.other }}' } });
        expect(savedFragments(onFragmentChange).pop()).toMatch(
          /retries: ["']?\$\{\{ consts\.other \}\}["']?/
        );

        fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyoutBack'));
        expect(
          within(screen.getByTestId('workflowStepConfigField-with.retries')).getByTestId(
            'workflowReferenceChip'
          )
        ).toHaveTextContent('consts.other');
      });

      it('starts empty when the typed value kept on Data is not a reference', () => {
        const { onFragmentChange } = renderSwitchy(
          'name: s\ntype: switchy\nwith:\n  retries: 3\n  debug: false\n'
        );
        for (const field of ['retries', 'debug']) {
          fireEvent.click(screen.getByTestId(`workflowStepConfigField-with.${field}-source-data`));
          fireEvent.click(screen.getByTestId(`workflowStepConfigField-with.${field}-expand`));
          expect(screen.getByTestId('workflowFieldEditorSubFlyoutTextarea')).toHaveValue('');
          fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyoutBack'));
        }
        // Opening the editor alone changes nothing.
        expect(savedFragments(onFragmentChange).every((f) => /retries: 3/.test(f))).toBe(true);
        expect(savedFragments(onFragmentChange).every((f) => /debug: false/.test(f))).toBe(true);
      });

      it('does not write a typed or half-written draft into a number or yes/no field', () => {
        const { onFragmentChange } = renderSwitchy(
          'name: s\ntype: switchy\nwith:\n  debug: ${{ consts.flag }}\n'
        );
        fireEvent.click(screen.getByTestId('workflowStepConfigField-with.debug-expand'));
        const textarea = screen.getByTestId(
          'workflowFieldEditorSubFlyoutTextarea'
        ) as HTMLTextAreaElement;
        const before = savedFragments(onFragmentChange).length;

        fireEvent.change(textarea, { target: { value: 'yes' } });
        fireEvent.change(textarea, { target: { value: '${{ consts.fl' } });
        expect(savedFragments(onFragmentChange).slice(before).join('')).not.toMatch(
          /yes|consts\.fl\b/
        );
        expect(savedFragments(onFragmentChange).pop()).toMatch(/consts\.flag/);
      });

      it('clearing the editor removes the key and stays on Data', () => {
        const { onFragmentChange } = renderSwitchy(
          'name: s\ntype: switchy\nwith:\n  retries: ${{ consts.limit }}\n'
        );
        fireEvent.click(screen.getByTestId('workflowStepConfigField-with.retries-expand'));
        fireEvent.change(screen.getByTestId('workflowFieldEditorSubFlyoutTextarea'), {
          target: { value: '' },
        });
        expect(savedFragments(onFragmentChange).pop()).not.toMatch(/retries/);
        fireEvent.click(screen.getByTestId('workflowFieldEditorSubFlyoutBack'));
        expect(screen.getByTestId('workflowStepConfigField-with.retries')).toHaveTextContent(
          'Type { to insert data'
        );
      });

      it('keeps a dropdown reference in the text form', () => {
        const { onFragmentChange } = renderSwitchy(
          'name: s\ntype: switchy\nwith:\n  method: GET\n'
        );
        const textarea = openExpanded('method');
        fireEvent.change(textarea, { target: { value: '{{ inputs.method }}' } });
        expect(savedFragments(onFragmentChange).pop()).toMatch(
          /method: ["']?\{\{ inputs\.method \}\}["']?/
        );
      });
    });

    it('offers no references or switch for a fixed-only loop cap', () => {
      renderPanel({
        stepType: 'while',
        initialFragment:
          'name: w\ntype: while\ncondition: "x"\nmax-iterations: 10\nsteps:\n  - name: a\n    type: console\n    with:\n      message: hi\n',
      });
      const field = screen.getByTestId('workflowStepConfigField-max-iterations');
      const row = field.closest('.workflowStepConfigFieldRow') as HTMLElement;
      // The number way of the max-iterations choice.
      expect(field).toHaveValue(10);
      expect(row).toHaveTextContent('Read exactly as typed');
      expect(within(row).queryByTestId('workflowStepConfigDataReference')).not.toBeInTheDocument();
      expect(
        within(row).queryByTestId('workflowStepConfigField-max-iterations-source-data')
      ).not.toBeInTheDocument();
    });
  });

  describe('reference chips in text controls', () => {
    const listDefinition = {
      version: '1',
      name: 'demo',
      enabled: true,
      triggers: [{ type: 'manual' }],
      consts: { tags: ['a', 'b'] },
      steps: [{ name: 'notify', type: 'slack', with: { message: 'x' } }],
    } as unknown as WorkflowYaml;

    it('draws references as chips with accessible names, and edits as plain text', () => {
      renderPanel();
      const readView = screen.getByTestId('workflowStepConfigField-with.message');
      expect(readView).toHaveAttribute('data-mode', 'read');
      const chip = within(readView).getByTestId('workflowReferenceChip');
      expect(chip).toHaveAttribute('aria-label', 'Reference inputs.user, unknown');
      expect(chip).toHaveTextContent('inputs.user');
      expect(readView).toHaveTextContent('Hi');
      // Focusing swaps in the editor, which holds the real text (braces included).
      expect(activateField('workflowStepConfigField-with.message')).toHaveValue(
        'Hi {{ inputs.user }}'
      );
    });

    it('lets only the last text run shrink so a long sentence never squeezes a chip', () => {
      renderPanel({
        initialFragment:
          'name: n\ntype: slack\nconnector-id: abc\nwith:\n  message: "Found {{ inputs.user }} in a long sentence"\n',
      });
      const readView = screen.getByTestId('workflowStepConfigField-with.message');
      const flex = (element: Element) => {
        const { flexGrow, flexShrink } = getComputedStyle(element);
        return `${flexGrow} ${flexShrink}`;
      };
      const [leading, trailing] = Array.from(readView.querySelectorAll('[data-run-offset]'));
      const chip = readView.querySelector('[data-ref-start]') as Element;
      expect(flex(leading)).toBe('0 0');
      expect(flex(chip)).toBe('0 0');
      // The trailing text is the one that gives way (with an ellipsis).
      expect(flex(trailing)).toBe('0 1');
      expect(getComputedStyle(trailing).textOverflow).toBe('ellipsis');
    });

    it('draws a comparison in an if condition as a boolean pill, not unknown', () => {
      renderPanel({
        stepType: 'if',
        initialFragment:
          'name: gate\ntype: if\ncondition: "${{ event.alerts[0] != blank }}"\nsteps:\n  - name: a\n    type: console\n    with:\n      message: hi\n',
      });
      const chip = within(screen.getByTestId('workflowStepConfigField-condition')).getByTestId(
        'workflowReferenceChip'
      );
      expect(chip).toHaveAttribute('aria-label', 'Reference event.alerts[0] != blank, boolean');
    });

    it('does not flag a whole value-form reference just because JSON quotes it', () => {
      renderPanel({
        initialFragment:
          'name: n\ntype: slack\nconnector-id: abc\nwith:\n  message: hi\n  query:\n    value: "${{ inputs.x }}"\n',
      });
      const chip = within(screen.getByTestId('workflowStepConfigField-with.query')).getByTestId(
        'workflowReferenceChip'
      );
      expect(chip).toHaveAttribute('data-tone', 'neutral');
    });

    it('opens the dropdown on the chip to swap it when a chip is clicked', () => {
      renderPanel();
      const chip = within(screen.getByTestId('workflowStepConfigField-with.message')).getByTestId(
        'workflowReferenceChip'
      );
      fireEvent.click(chip);
      expect(screen.getByTestId('workflowDataReferenceTypeahead')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowDataReferenceSearch')).not.toBeInTheDocument();
    });

    it('teaches { as the trigger in an empty plain text field', () => {
      renderPanel({
        initialFragment: 'name: n\ntype: slack\nconnector-id: abc\nwith:\n  message: ""\n',
      });
      expect(screen.getByTestId('workflowStepConfigField-with.message')).toHaveTextContent(
        'Type { to insert data'
      );
    });

    it('opens the dropdown on a single typed { in plain text', () => {
      renderPanel({
        initialFragment: 'name: n\ntype: slack\nconnector-id: abc\nwith:\n  message: "Hi "\n',
      });
      fireEvent.change(activateField('workflowStepConfigField-with.message'), {
        target: { value: 'Hi {', selectionStart: 4, selectionEnd: 4 },
      });
      expect(screen.getByTestId('workflowDataReferenceTypeahead')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowDataReferenceSearch')).not.toBeInTheDocument();
    });

    it('does not treat { as a trigger inside a JSON field', () => {
      renderPanel({
        initialFragment:
          'name: n\ntype: slack\nconnector-id: abc\nwith:\n  message: hi\n  query:\n    a: 1\n',
      });
      fireEvent.change(activateField('workflowStepConfigField-with.query'), {
        target: { value: '{ "a": 1 }{', selectionStart: 11, selectionEnd: 11 },
      });
      expect(screen.queryByTestId('workflowDataReferenceSearch')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowDataReferenceTypeahead')).not.toBeInTheDocument();
    });

    it('warns about a list inside a sentence and rewrites it as JSON text', () => {
      const { onFragmentChange } = renderPanel({
        workflowDefinition: listDefinition,
        initialFragment:
          'name: notify\ntype: slack\nconnector-id: abc\nwith:\n  message: "Tags {{ consts.tags }} done"\n',
      });
      const chip = within(screen.getByTestId('workflowStepConfigField-with.message')).getByTestId(
        'workflowReferenceChip'
      );
      expect(chip).toHaveAttribute('data-tone', 'warning');
      expect(
        screen.getByTestId('workflowStepConfigField-with.message-containerCallout')
      ).toBeVisible();

      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.message-insertAsJson'));
      const saved = onFragmentChange.mock.calls[
        onFragmentChange.mock.calls.length - 1
      ][0] as string;
      expect(saved).toContain('Tags {{ consts.tags | json }} done');
      expect(
        screen.queryByTestId('workflowStepConfigField-with.message-containerCallout')
      ).not.toBeInTheDocument();
    });

    it('dismisses the warning with "Keep as is" without changing the text', () => {
      const { onFragmentChange } = renderPanel({
        workflowDefinition: listDefinition,
        initialFragment:
          'name: notify\ntype: slack\nconnector-id: abc\nwith:\n  message: "Tags {{ consts.tags }} done"\n',
      });
      fireEvent.click(screen.getByTestId('workflowStepConfigField-with.message-keepAsIs'));
      expect(
        screen.queryByTestId('workflowStepConfigField-with.message-containerCallout')
      ).not.toBeInTheDocument();
      const writes = onFragmentChange.mock.calls.map(([fragment]) => fragment as string);
      expect(writes.every((fragment) => !fragment.includes('| json'))).toBe(true);
    });
  });

  describe('key/value rows', () => {
    const setStep = (withBlock: string) => ({
      stepType: 'data.set',
      initialFragment: `name: vars\ntype: data.set\nwith:${withBlock}\n`,
    });
    const lastFragment = (spy: jest.Mock) => spy.mock.calls[spy.mock.calls.length - 1][0] as string;

    it('shows the map of a data.set step as Variables rows', () => {
      renderPanel(setStep('\n  alert_count: "3"\n  user_name: ana'));
      expect(screen.getByText('Variables')).toBeInTheDocument();
      expect(screen.getByTestId('workflowStepConfigField-with-key-0')).toHaveValue('alert_count');
      expect(screen.getByTestId('workflowStepConfigField-with-key-1')).toHaveValue('user_name');
      expect(activateField('workflowStepConfigField-with-value-1')).toHaveValue('ana');
      expect(screen.getByTestId('workflowStepConfigField-with-add')).toHaveTextContent(
        'Add variable'
      );
    });

    it('starts an empty data.set with just the add button, and writes rows as they are named', () => {
      const { onFragmentChange } = renderPanel(setStep(' {}'));
      expect(screen.queryByTestId('workflowStepConfigField-with-key-0')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('workflowStepConfigField-with-add'));
      // A row without a name is a draft: nothing is written for it yet.
      expect(lastFragment(onFragmentChange)).not.toMatch(/: ""/);

      fireEvent.change(screen.getByTestId('workflowStepConfigField-with-key-0'), {
        target: { value: 'status' },
      });
      fireEvent.change(activateField('workflowStepConfigField-with-value-0'), {
        target: { value: 'escalated' },
      });
      expect(lastFragment(onFragmentChange)).toMatch(/status: escalated/);
    });

    it('flags a repeated name and does not write the repeat', () => {
      const { onFragmentChange } = renderPanel(setStep('\n  user_name: ana'));
      fireEvent.click(screen.getByTestId('workflowStepConfigField-with-add'));
      fireEvent.change(screen.getByTestId('workflowStepConfigField-with-key-1'), {
        target: { value: 'user_name' },
      });
      fireEvent.change(activateField('workflowStepConfigField-with-value-1'), {
        target: { value: 'bob' },
      });
      expect(screen.getByText('Duplicate name "user_name"')).toBeInTheDocument();
      expect(lastFragment(onFragmentChange)).toMatch(/user_name: ana/);
      expect(lastFragment(onFragmentChange)).not.toMatch(/bob/);
    });

    it('keeps rows in the order shown and removes a row on its trash button', () => {
      const { onFragmentChange } = renderPanel(setStep('\n  zeta: "1"\n  alpha: "2"'));
      fireEvent.click(screen.getByTestId('workflowStepConfigField-with-add'));
      fireEvent.change(screen.getByTestId('workflowStepConfigField-with-key-2'), {
        target: { value: 'mid' },
      });
      const keys = (lastFragment(onFragmentChange).match(/^ {2}(\w+):/gm) ?? []).map((k) =>
        k.trim()
      );
      expect(keys).toEqual(['zeta:', 'alpha:', 'mid:']);

      fireEvent.click(screen.getByTestId('workflowStepConfigField-with-remove-0'));
      expect(lastFragment(onFragmentChange)).not.toMatch(/zeta/);
      expect(lastFragment(onFragmentChange)).toMatch(/alpha: "2"/);
    });

    describe('a single word typed as a value', () => {
      const typeValue = (word: string) => {
        const view = renderPanel(setStep(' {}'));
        fireEvent.click(screen.getByTestId('workflowStepConfigField-with-add'));
        fireEvent.change(screen.getByTestId('workflowStepConfigField-with-key-0'), {
          target: { value: 'flag' },
        });
        const cell = activateField('workflowStepConfigField-with-value-0');
        fireEvent.change(cell, { target: { value: word } });
        fireEvent.blur(cell);
        return lastFragment(view.onFragmentChange);
      };

      it.each([
        ['true', 'flag: true\n'],
        ['True', 'flag: true\n'],
        ['false', 'flag: false\n'],
        ['null', 'flag: null\n'],
        ['~', 'flag: null\n'],
        ['0', 'flag: 0\n'],
        ['1', 'flag: 1\n'],
        ['-1', 'flag: -1\n'],
        ['1.1', 'flag: 1.1\n'],
        ['-1.1', 'flag: -1.1\n'],
        ['[]', 'flag: []\n'],
        ['["a","b"]', 'flag:\n    - a\n    - b\n'],
        ['["a", "b c"]', 'flag:\n    - a\n    - b c\n'],
        ['[{"a":1}]', 'flag:\n    - a: 1\n'],
      ])('%s is written as a YAML value of its own type', (word, line) => {
        expect(typeValue(word)).toContain(line);
      });

      it.each([
        ['undefined', 'flag: undefined\n'],
        ['true_false', 'flag: true_false\n'],
        ['1N', 'flag: 1N\n'],
        ['yes', 'flag: yes\n'],
        ['true false', 'flag: true false\n'],
        ['007', 'flag: "007"\n'],
        ['1.10', 'flag: "1.10"\n'],
        ['1e3', 'flag: "1e3"\n'],
        ['12345678901234567890', 'flag: "12345678901234567890"\n'],
        ['[a]', 'flag: "[a]"\n'],
        ['#c', 'flag: "#c"\n'],
        ['[1.0]', 'flag: "[1.0]"\n'],
      ])('%s stays text', (word, line) => {
        expect(typeValue(word)).toContain(line);
      });

      // A whole reference keeps its type, so on blur it is written in the value form.
      it.each([
        ['{{x}}', 'flag: ${{ x }}\n'],
        ['{{ x }}', 'flag: ${{ x }}\n'],
      ])('%s is written as a value reference', (word, line) => {
        expect(typeValue(word)).toContain(line);
      });

      it('keeps what was typed as text until the cell loses focus', () => {
        const { onFragmentChange } = renderPanel(setStep(' {}'));
        fireEvent.click(screen.getByTestId('workflowStepConfigField-with-add'));
        fireEvent.change(screen.getByTestId('workflowStepConfigField-with-key-0'), {
          target: { value: 'flag' },
        });
        const cell = activateField('workflowStepConfigField-with-value-0');
        fireEvent.change(cell, { target: { value: 'true' } });
        expect(lastFragment(onFragmentChange)).toContain('flag: "true"\n');
        fireEvent.blur(cell);
        expect(lastFragment(onFragmentChange)).toContain('flag: true\n');
      });

      it('leaves a stored string alone, whether or not another row is edited', () => {
        const { onFragmentChange } = renderPanel(setStep('\n  quoted: "true"\n  other: x'));
        // Into the cell and out again, with no change.
        const quoted = activateField('workflowStepConfigField-with-value-0');
        fireEvent.blur(quoted);
        expect(lastFragment(onFragmentChange)).toContain('quoted: "true"');

        const other = activateField('workflowStepConfigField-with-value-1');
        fireEvent.change(other, { target: { value: 'false' } });
        fireEvent.blur(other);
        expect(lastFragment(onFragmentChange)).toContain('quoted: "true"');
        expect(lastFragment(onFragmentChange)).toContain('other: false');
      });

      it.each(['true', '[]', '["a","b"]'])(
        'shows %s as JSON, like any value that is not text',
        (word) => {
          typeValue(word);
          expect(screen.getByTestId('workflowStepConfigField-with-value-0')).toHaveAttribute(
            'data-language',
            'json'
          );
        }
      );
    });

    it('shows a value that is not text as JSON and keeps its type', () => {
      const { onFragmentChange } = renderPanel(setStep('\n  retries: 5'));
      const cell = screen.getByTestId('workflowStepConfigField-with-value-0');
      expect(cell).toHaveAttribute('data-language', 'json');
      fireEvent.change(activateField('workflowStepConfigField-with-value-0'), {
        target: { value: '7' },
      });
      expect(lastFragment(onFragmentChange)).toMatch(/retries: 7/);
    });

    it('keeps a whole reference typed and writes one inside a sentence as text, on blur', () => {
      // One character short of a whole reference, so the last keystroke completes it.
      const whole = renderPanel(setStep('\n  hits: "{{ steps.search.output.hits }"'));
      const cell = activateField('workflowStepConfigField-with-value-0');
      fireEvent.change(cell, {
        target: { value: '{{ steps.search.output.hits }}', selectionStart: 30, selectionEnd: 30 },
      });
      fireEvent.blur(cell);
      expect(lastFragment(whole.onFragmentChange)).toMatch(
        /hits: \$\{\{ steps\.search\.output\.hits \}\}/
      );
    });

    it('does not rewrite a stored reference just because its cell was focused and left', () => {
      const { onFragmentChange } = renderPanel(setStep("\n  window: \"{{ 'now' | date: '%s' }}\""));
      const before = onFragmentChange.mock.calls.length;
      fireEvent.blur(activateField('workflowStepConfigField-with-value-0'));
      const written = onFragmentChange.mock.calls.slice(before).map(([fragment]) => fragment);
      expect(written.every((fragment) => !fragment.includes('${{'))).toBe(true);
    });

    it('rewrites a value-form reference inside a sentence as text, on blur', () => {
      const sentence = renderPanel(setStep('\n  note: "Found ${{ steps.search.output.total }"'));
      const cell = activateField('workflowStepConfigField-with-value-0');
      fireEvent.change(cell, {
        target: {
          value: 'Found ${{ steps.search.output.total }}',
          selectionStart: 38,
          selectionEnd: 38,
        },
      });
      fireEvent.blur(cell);
      expect(lastFragment(sentence.onFragmentChange)).toMatch(
        /note: Found \{\{ steps\.search\.output\.total \}\}/
      );
    });

    it('edits scalar maps such as HTTP headers as rows too', () => {
      const headerConnectors: ConnectorContractUnion[] = [
        {
          type: 'fetcher',
          hasConnectorId: false,
          paramsSchema: z.object({ headers: z.record(z.string(), z.string()).optional() }),
          outputSchema: z.unknown(),
          summary: 'Fetcher',
          description: null,
        } as unknown as ConnectorContractUnion,
      ];
      renderPanel({
        stepType: 'fetcher',
        connectors: headerConnectors,
        initialFragment:
          'name: f\ntype: fetcher\nwith:\n  headers:\n    Content-Type: application/json\n',
      });
      expect(screen.getByTestId('workflowStepConfigField-with.headers-key-0')).toHaveValue(
        'Content-Type'
      );
      expect(screen.getByTestId('workflowStepConfigField-with.headers-add')).toHaveTextContent(
        'Add field'
      );
    });
  });

  describe('one value or a few', () => {
    const listConnectors: ConnectorContractUnion[] = [
      {
        type: 'lister',
        hasConnectorId: false,
        paramsSchema: z.object({
          index: z.union([z.string(), z.array(z.string())]).optional(),
          tags: z.array(z.string()).optional(),
          status: z.array(z.enum(['open', 'closed'])).optional(),
        }),
        outputSchema: z.unknown(),
        summary: 'Lister',
        description: null,
      } as unknown as ConnectorContractUnion,
    ];
    const renderLister = (withBlock: string) =>
      renderPanel({
        stepType: 'lister',
        connectors: listConnectors,
        initialFragment: `name: l\ntype: lister\nwith:${withBlock}\n`,
      });
    const lastFragment = (spy: jest.Mock) => spy.mock.calls[spy.mock.calls.length - 1][0] as string;
    const savedTags = (spy: jest.Mock): unknown =>
      parseDocument(lastFragment(spy)).toJS().with.tags;
    const searchInput = (testId: string) =>
      within(screen.getByTestId(testId)).getByTestId('comboBoxSearchInput');
    const addTag = (testId: string, text: string) => {
      fireEvent.change(searchInput(testId), { target: { value: text } });
      fireEvent.keyDown(searchInput(testId), { key: 'Enter' });
    };

    it('keeps one value a plain string, makes two a list, and collapses back to one', () => {
      const { onFragmentChange } = renderLister('\n  index: logs-*');
      const field = 'workflowStepConfigField-with.index';
      expect(screen.getByTestId(field)).toHaveTextContent('logs-*');

      addTag(field, 'metrics-*');
      expect(lastFragment(onFragmentChange)).toMatch(/index:\s*\n\s+- logs-\*\n\s+- metrics-\*/);

      // Backspace in the empty input removes the last tag.
      fireEvent.keyDown(searchInput(field), { key: 'Backspace' });
      expect(lastFragment(onFragmentChange)).toMatch(/index: logs-\*/);
    });

    it('keeps a list even down to one value when the schema does not accept a single value', () => {
      const { onFragmentChange } = renderLister('\n  tags: [a, b]');
      const field = 'workflowStepConfigField-with.tags';
      fireEvent.keyDown(searchInput(field), { key: 'Backspace' });
      expect(savedTags(onFragmentChange)).toEqual(['a']);
    });

    it('offers only the fixed choices for an enum list', () => {
      const { onFragmentChange } = renderLister('\n  status: [open]');
      addTag('workflowStepConfigField-with.status', 'bogus');
      expect(lastFragment(onFragmentChange)).not.toMatch(/bogus/);
    });

    it('takes the whole list from earlier data and writes the value form', () => {
      const { onFragmentChange } = renderLister('\n  tags: [a]');
      const field = 'workflowStepConfigField-with.tags';
      fireEvent.click(screen.getByTestId(`${field}-source-data`));
      fireEvent.focusIn(screen.getByTestId(`${field}-pick`));
      act(() => {
        insertIntoActiveDataReferenceTarget('{{ steps.find.output.indices }}');
      });
      expect(lastFragment(onFragmentChange)).toMatch(
        /tags: \$\{\{ steps\.find\.output\.indices \}\}/
      );
    });

    it('draws a reference tag as a pill with the type the workflow gives it, and writes it back as stored', () => {
      const definition = {
        version: '1',
        name: 'demo',
        enabled: true,
        triggers: [{ type: 'manual' }],
        consts: { owner: 'ana' },
        steps: [{ name: 'l', type: 'lister', with: {} }],
      } as unknown as WorkflowYaml;
      const { onFragmentChange } = renderPanel({
        stepType: 'lister',
        connectors: listConnectors,
        workflowDefinition: definition,
        initialFragment:
          'name: l\ntype: lister\nwith:\n  tags:\n    - "{{ consts.owner }}"\n    - plain\n',
      });
      const field = within(screen.getByTestId('workflowStepConfigField-with.tags'));

      expect(field.getByText('consts.owner')).toBeInTheDocument();
      expect(screen.getByTestId('workflowStepConfigField-with.tags')).not.toHaveTextContent('{{');
      expect(field.getAllByTestId('euiComboBoxPill')[0]).toHaveAttribute(
        'title',
        'consts.owner\nstring · written as text'
      );

      addTag('workflowStepConfigField-with.tags', 'extra');
      expect(lastFragment(onFragmentChange)).toMatch(
        /- "\{\{ consts\.owner \}\}"\n\s+- plain\n\s+- extra/
      );
    });

    describe('data as an entry of a list field', () => {
      const definition = {
        version: '1',
        name: 'demo',
        enabled: true,
        triggers: [{ type: 'manual' }],
        consts: { owner: 'ana', tags: ['a', 'b'] },
        steps: [{ name: 'l', type: 'lister', with: {} }],
      } as unknown as WorkflowYaml;
      const testId = (field: string) => `workflowStepConfigField-with.${field}`;
      const renderEntries = (withBlock: string) =>
        renderPanel({
          stepType: 'lister',
          connectors: listConnectors,
          workflowDefinition: definition,
          initialFragment: `name: l\ntype: lister\nwith:${withBlock}\n`,
        });
      // Picks through the data button on the tags box, as the picker's insert would.
      const pickEntry = (field: string, token: string) => {
        fireEvent.focusIn(screen.getByTestId(`${testId(field)}-pick`));
        act(() => {
          insertIntoActiveDataReferenceTarget(token);
        });
      };

      it('names the two sides of a list Entries and From data, and leaves the other fields alone', () => {
        renderEntries('\n  tags: [a]');
        const switchOf = (field: string) => screen.getByTestId(`${testId(field)}-source`);
        expect(switchOf('tags')).toHaveTextContent('Entries');
        expect(switchOf('tags')).toHaveTextContent('From data');
        expect(switchOf('tags')).not.toHaveTextContent('Fixed');
      });

      it('adds a single value as an entry, as text, after the entries already there', () => {
        const { onFragmentChange } = renderEntries('\n  tags: [a, b]');
        pickEntry('tags', '{{ consts.owner }}');
        const saved = lastFragment(onFragmentChange);
        expect(savedTags(onFragmentChange)).toEqual(['a', 'b', '{{ consts.owner }}']);
        expect(saved).not.toContain('${{');
        expect(within(screen.getByTestId(testId('tags'))).getByText('consts.owner')).toBeVisible();
        expect(screen.getByTestId(`${testId('tags')}-source-fixed`)).toHaveAttribute(
          'aria-pressed',
          'true'
        );
      });

      it('adds a reference of unknown type as an entry too', () => {
        const { onFragmentChange } = renderEntries('\n  tags: [a]');
        pickEntry('tags', '{{ inputs.unknown }}');
        expect(savedTags(onFragmentChange)).toEqual(['a', '{{ inputs.unknown }}']);
      });

      it('does not add an entry that is already there', () => {
        const { onFragmentChange } = renderEntries(
          '\n  tags:\n    - "{{ consts.owner }}"\n    - plain'
        );
        pickEntry('tags', '{{ consts.owner }}');
        const saved = lastFragment(onFragmentChange);
        expect(saved.match(/consts\.owner/g) ?? []).toHaveLength(1);
        expect(saved).toContain('- plain');
      });

      it('uses a known list as the whole list when there are no entries yet', () => {
        // An empty optional list is hidden, so empty the only entry instead of starting empty.
        const { onFragmentChange } = renderEntries('\n  tags: [a]');
        fireEvent.keyDown(
          within(screen.getByTestId(testId('tags'))).getByTestId('comboBoxSearchInput'),
          {
            key: 'Backspace',
          }
        );
        pickEntry('tags', '{{ consts.tags }}');
        expect(lastFragment(onFragmentChange)).toMatch(/tags: "?\$\{\{ consts\.tags \}\}"?/);
        expect(screen.getByTestId(`${testId('tags')}-source-data`)).toHaveAttribute(
          'aria-pressed',
          'true'
        );
        expect(screen.queryByTestId(`${testId('tags')}-replaceConfirm`)).not.toBeInTheDocument();
      });

      it('asks before a known list replaces the entries, and keeps them on Cancel', () => {
        const { onFragmentChange } = renderEntries('\n  tags: [a, b]');
        const writes = onFragmentChange.mock.calls.length;
        pickEntry('tags', '{{ consts.tags }}');
        expect(screen.getByTestId(`${testId('tags')}-replaceConfirm`)).toBeInTheDocument();
        expect(onFragmentChange.mock.calls.length).toBe(writes);

        fireEvent.click(
          within(screen.getByTestId(`${testId('tags')}-replaceConfirm`)).getByText('Cancel')
        );
        expect(screen.queryByTestId(`${testId('tags')}-replaceConfirm`)).not.toBeInTheDocument();
        expect(onFragmentChange.mock.calls.length).toBe(writes);
        expect(within(screen.getByTestId(testId('tags'))).getByText('b')).toBeInTheDocument();
      });

      it('replaces the entries with the known list once confirmed', () => {
        const { onFragmentChange } = renderEntries('\n  tags: [a, b]');
        pickEntry('tags', '{{ consts.tags }}');
        fireEvent.click(
          within(screen.getByTestId(`${testId('tags')}-replaceConfirm`)).getByText('Replace')
        );
        expect(lastFragment(onFragmentChange)).toMatch(/tags: "?\$\{\{ consts\.tags \}\}"?/);
        expect(screen.getByTestId(`${testId('tags')}-source-data`)).toHaveAttribute(
          'aria-pressed',
          'true'
        );
      });

      it('offers no data button on a list with fixed choices', () => {
        renderEntries('\n  status: [open]');
        expect(screen.queryByTestId(`${testId('status')}-pick`)).not.toBeInTheDocument();
      });
    });

    describe('the whole-list side of a list field', () => {
      const definition = {
        version: '1',
        name: 'demo',
        enabled: true,
        triggers: [{ type: 'manual' }],
        consts: { owner: 'ana', tags: ['a', 'b'] },
        steps: [{ name: 'l', type: 'lister', with: {} }],
      } as unknown as WorkflowYaml;
      // `tags` is array-only; `index` also accepts a single value.
      // A text kept from Fixed is shown, and a reference inserted goes where the caret is: `startEmpty` clears it.
      const pickWhole = (withBlock: string, field: string, token: string, startEmpty = false) => {
        const view = renderPanel({
          stepType: 'lister',
          connectors: listConnectors,
          workflowDefinition: definition,
          initialFragment: `name: l\ntype: lister\nwith:${withBlock}\n`,
        });
        const testId = `workflowStepConfigField-with.${field}`;
        fireEvent.click(screen.getByTestId(`${testId}-source-data`));
        if (startEmpty) fireEvent.click(screen.getByTestId(`${testId}-clear`));
        fireEvent.focusIn(screen.getByTestId(`${testId}-pick`));
        act(() => {
          insertIntoActiveDataReferenceTarget(token);
        });
        return { ...view, testId };
      };

      it('adds a known single value as an entry, after the entries already there, when the field needs a list', () => {
        const { onFragmentChange, testId } = pickWhole(
          '\n  tags: [a, b]',
          'tags',
          '{{ consts.owner }}'
        );
        const saved = lastFragment(onFragmentChange);
        expect(savedTags(onFragmentChange)).toEqual(['a', 'b', '{{ consts.owner }}']);
        expect(saved).not.toContain('${{');
        // Back on the entries, where the reference reads as a pill.
        expect(within(screen.getByTestId(testId)).getByText('consts.owner')).toBeInTheDocument();
      });

      it('does not add an entry that is already there', () => {
        const { onFragmentChange } = pickWhole(
          '\n  tags:\n    - "{{ consts.owner }}"\n    - plain',
          'tags',
          '{{ consts.owner }}'
        );
        const saved = lastFragment(onFragmentChange);
        expect(saved.match(/consts\.owner/g) ?? []).toHaveLength(1);
        expect(saved).toContain('- plain');
      });

      it('writes a known list as the whole value', () => {
        const { onFragmentChange } = pickWhole('\n  tags: [a]', 'tags', '{{ consts.tags }}');
        expect(lastFragment(onFragmentChange)).toMatch(/tags: \$\{\{ consts\.tags \}\}/);
      });

      it('writes a reference of unknown type as the whole value, as before', () => {
        const { onFragmentChange } = pickWhole('\n  tags: [a]', 'tags', '{{ inputs.unknown }}');
        expect(lastFragment(onFragmentChange)).toMatch(/tags: \$\{\{ inputs\.unknown \}\}/);
      });

      it('still writes a single value as the value when the field accepts one', () => {
        const { onFragmentChange } = pickWhole(
          '\n  index: logs-*',
          'index',
          '{{ consts.owner }}',
          true
        );
        expect(lastFragment(onFragmentChange)).toMatch(
          /index: ["']?\$\{\{ consts\.owner \}\}["']?/
        );
      });
    });

    describe('a stored text-form reference', () => {
      const constsDefinition = {
        version: '1',
        name: 'demo',
        enabled: true,
        triggers: [{ type: 'manual' }],
        consts: { name: 'logs-*', tags: ['a', 'b'] },
        steps: [{ name: 'l', type: 'lister', with: {} }],
      } as unknown as WorkflowYaml;
      const renderWithReference = (ref: string) =>
        renderPanel({
          stepType: 'lister',
          connectors: listConnectors,
          workflowDefinition: constsDefinition,
          initialFragment: `name: l\ntype: lister\nwith:\n  index: "${ref}"\n`,
        });

      it('is fine as one string for a field that accepts a single value', () => {
        renderWithReference('{{ consts.name }}');
        expect(screen.queryByTestId('workflowStepConfigField-with.index-keepType')).toBeNull();
      });

      it('is flagged when the reference is known to be a list', () => {
        renderWithReference('{{ consts.tags }}');
        expect(screen.getByTestId('workflowStepConfigField-with.index-keepType')).toBeVisible();
      });
    });

    it('opens foreach on earlier data when it is empty, and offers Fixed too', () => {
      renderPanel({
        initialFragment:
          'name: loop\ntype: foreach\nforeach: ""\nsteps:\n  - name: a\n    type: console\n    with:\n      message: hi\n',
        stepType: 'foreach',
      });
      expect(screen.getByTestId('workflowStepConfigField-foreach-pick')).toBeInTheDocument();
      expect(
        screen.getByTestId('workflowStepConfigField-foreach-source-fixed')
      ).toBeInTheDocument();
    });

    it('keeps a list of objects in the JSON editor instead of tags', () => {
      renderPanel({
        initialFragment:
          'name: loop\ntype: foreach\nforeach:\n  - id: 1\nsteps:\n  - name: a\n    type: console\n    with:\n      message: hi\n',
        stepType: 'foreach',
      });
      expect(screen.getByTestId('workflowStepConfigField-foreach')).toHaveAttribute(
        'data-language',
        'json'
      );
      expect(
        screen.queryByTestId('workflowStepConfigField-foreach-source-data')
      ).not.toBeInTheDocument();
    });
  });

  describe('condition of if and while', () => {
    const body = 'steps:\n  - name: a\n    type: console\n    with:\n      message: hi\n';
    const renderCondition = (stepType: string, condition: string) =>
      renderPanel({
        stepType,
        initialFragment: `name: gate\ntype: ${stepType}\ncondition: ${condition}\n${body}`,
      });
    const lastFragment = (spy: jest.Mock) => spy.mock.calls[spy.mock.calls.length - 1][0] as string;
    const pick = (token: string) => {
      // The read view gives way to the editor on focus; claim the insert target on the live one.
      fireEvent.focusIn(activateField('workflowStepConfigField-condition'));
      act(() => {
        insertIntoActiveDataReferenceTarget(token);
      });
    };

    it('writes a pick into an empty if condition as a whole value', () => {
      const { onFragmentChange } = renderCondition('if', '""');
      pick('{{ steps.a.output.ok }}');
      expect(lastFragment(onFragmentChange)).toMatch(
        /condition: ["']?\$\{\{ steps\.a\.output\.ok \}\}["']?/
      );
    });

    it('does the same for a while condition', () => {
      const { onFragmentChange } = renderCondition('while', '""');
      pick('{{ steps.a.output.ok }}');
      expect(lastFragment(onFragmentChange)).toMatch(
        /condition: ["']?\$\{\{ steps\.a\.output\.ok \}\}["']?/
      );
    });

    it('keeps the safe literal form once the condition already holds KQL', () => {
      const { onFragmentChange } = renderCondition('if', '"status : "');
      pick('{{ steps.a.output.status }}');
      const saved = lastFragment(onFragmentChange);
      expect(saved).toContain('{{ steps.a.output.status }}');
      expect(saved).not.toContain('${{');
    });

    it('keeps the value form when a pick replaces the only reference', () => {
      const { onFragmentChange } = renderCondition('if', '"${{ steps.a.output.ok }}"');
      fireEvent.click(
        within(screen.getByTestId('workflowStepConfigField-condition')).getByTestId(
          'workflowReferenceChip'
        )
      );
      act(() => {
        insertIntoActiveDataReferenceTarget('{{ steps.b.output.ok }}');
      });
      expect(lastFragment(onFragmentChange)).toMatch(
        /condition: ["']?\$\{\{ steps\.b\.output\.ok \}\}["']?/
      );
    });
  });

  describe('Map Collection', () => {
    const mapConnectors: ConnectorContractUnion[] = [
      {
        type: 'data.map',
        hasConnectorId: false,
        configSchema: z.object({
          items: z.unknown().meta({ workflowForm: { advanced: false, preferData: true } }),
        }),
        paramsSchema: z.object({
          fields: z
            .record(z.string(), z.union([z.string(), z.object({ a: z.string() })]))
            .meta({ workflowForm: { keyValue: true } }),
        }),
        outputSchema: z.unknown(),
        summary: 'Map Collection',
        description: null,
      } as unknown as ConnectorContractUnion,
    ];
    const renderMapper = (fragment: string) =>
      renderPanel({ stepType: 'data.map', connectors: mapConnectors, initialFragment: fragment });
    const lastFragment = (spy: jest.Mock) => spy.mock.calls[spy.mock.calls.length - 1][0] as string;

    it('shows Fields as name/value rows, with a record value left as JSON', () => {
      renderMapper(
        'name: mapper\ntype: data.map\nitems: ""\nwith:\n  fields:\n    id: "{{ item.id }}"\n    owner:\n      a: x\n'
      );
      expect(screen.getByTestId('workflowStepConfigField-with.fields-key-0')).toHaveValue('id');
      expect(screen.getByTestId('workflowStepConfigField-with.fields-key-1')).toHaveValue('owner');
      expect(screen.getByTestId('workflowStepConfigField-with.fields-value-1')).toHaveAttribute(
        'data-language',
        'json'
      );
      expect(screen.getByTestId('workflowStepConfigField-with.fields-add')).toHaveTextContent(
        'Add field'
      );
    });

    it('keeps a typed word as text, because the values of this map are text', () => {
      const { onFragmentChange } = renderMapper(
        'name: mapper\ntype: data.map\nitems: ""\nwith:\n  fields:\n    id: x\n'
      );
      const cell = activateField('workflowStepConfigField-with.fields-value-0');
      fireEvent.change(cell, { target: { value: 'true' } });
      fireEvent.blur(cell);
      expect(lastFragment(onFragmentChange)).toContain('id: "true"');

      const again = activateField('workflowStepConfigField-with.fields-value-0');
      fireEvent.change(again, { target: { value: '["a"]' } });
      fireEvent.blur(again);
      expect(lastFragment(onFragmentChange)).toContain('id: \'["a"]\'');
    });

    describe('a field that uses $map', () => {
      const withMap =
        'name: mapper\ntype: data.map\nitems: ""\nwith:\n  fields:\n    tags:\n      $map:\n        items: "${{ item.tags }}"\n        item: tag\n      name: "${{ tag.name }}"\n    owner:\n      a: x\n    id: "{{ item.id }}"\n';

      it('shows its YAML read-only, with a pointer to the YAML tab, instead of a JSON editor', () => {
        renderMapper(withMap);
        const cell = screen.getByTestId('workflowStepConfigField-with.fields-value-0');
        expect(cell).toHaveAttribute('readonly');
        expect(cell).not.toHaveAttribute('data-language');
        expect((cell as HTMLTextAreaElement).value).toContain('$map:');
        expect((cell as HTMLTextAreaElement).value).toContain('items: ${{ item.tags }}');
        expect(
          screen.getByTestId('workflowStepConfigField-with.fields-value-0-yamlHint')
        ).toHaveTextContent('Uses $map, which the form cannot edit. Edit it in the YAML tab.');
      });

      it('leaves the other rows as they are', () => {
        renderMapper(withMap);
        expect(screen.getByTestId('workflowStepConfigField-with.fields-value-1')).toHaveAttribute(
          'data-language',
          'json'
        );
        expect(
          screen.queryByTestId('workflowStepConfigField-with.fields-value-1-yamlHint')
        ).not.toBeInTheDocument();
      });

      it('does not change it when another row is edited, and lets the row be removed', () => {
        const { onFragmentChange } = renderMapper(withMap);
        const cell = activateField('workflowStepConfigField-with.fields-value-2');
        fireEvent.change(cell, { target: { value: '{{ item.key }}' } });
        fireEvent.blur(cell);
        const edited = lastFragment(onFragmentChange);
        expect(edited).toContain('$map:');
        expect(edited).toContain('items: ${{ item.tags }}');
        expect(edited).toContain('item: tag');
        expect(edited).toContain('name: ${{ tag.name }}');

        fireEvent.click(screen.getByTestId('workflowStepConfigField-with.fields-remove-0'));
        expect(lastFragment(onFragmentChange)).not.toContain('$map');
      });

      it('is found deeper in a value', () => {
        renderMapper(
          'name: mapper\ntype: data.map\nitems: ""\nwith:\n  fields:\n    deep:\n      a:\n        b:\n          $map:\n            items: "${{ x }}"\n'
        );
        expect(
          screen.getByTestId('workflowStepConfigField-with.fields-value-0-yamlHint')
        ).toBeInTheDocument();
      });
    });

    it('opens Items on earlier data when it is empty, and offers Fixed too', () => {
      renderMapper('name: mapper\ntype: data.map\nitems: ""\nwith:\n  fields:\n    id: x\n');
      expect(screen.getByTestId('workflowStepConfigField-items-pick')).toBeInTheDocument();
      expect(screen.getByTestId('workflowStepConfigField-items-source-fixed')).toBeInTheDocument();
    });

    it('does not mark Items as required', () => {
      renderMapper('name: mapper\ntype: data.map\nitems: ""\nwith:\n  fields:\n    id: x\n');
      expect(screen.queryByText('Items is required')).not.toBeInTheDocument();
    });

    it('writes a whole reference as a value, and goes back to a JSON editor on Fixed', () => {
      const { onFragmentChange } = renderMapper(
        'name: mapper\ntype: data.map\nitems: ""\nwith:\n  fields:\n    id: x\n'
      );
      fireEvent.focusIn(screen.getByTestId('workflowStepConfigField-items-pick'));
      act(() => {
        insertIntoActiveDataReferenceTarget('{{ steps.fetch.output.hits }}');
      });
      expect(lastFragment(onFragmentChange)).toMatch(
        /items: ["']?\$\{\{ steps\.fetch\.output\.hits \}\}["']?/
      );

      fireEvent.click(screen.getByTestId('workflowStepConfigField-items-source-fixed'));
      expect(lastFragment(onFragmentChange)).not.toMatch(/items/);
      expect(screen.getByTestId('workflowStepConfigField-items')).toHaveAttribute(
        'data-language',
        'json'
      );
    });

    it('opens the expanded editor from Items on Data, which holds a Liquid block as it is', () => {
      const { onFragmentChange } = renderMapper(
        'name: mapper\ntype: data.map\nitems: |-\n  {% liquid\n    assign a = "x"\n  %}\nwith:\n  fields:\n    id: x\n'
      );
      expect(screen.getByTestId('workflowStepConfigField-items-source-data')).toHaveAttribute(
        'aria-pressed',
        'true'
      );

      // The one-line input would flatten the lines: a click opens the expanded editor instead.
      fireEvent.click(screen.getByTestId('workflowStepConfigField-items'));
      const textarea = screen.getByTestId(
        'workflowFieldEditorSubFlyoutTextarea'
      ) as HTMLTextAreaElement;
      expect(textarea.value).toBe('{% liquid\n  assign a = "x"\n%}');
      expect(lastFragment(onFragmentChange)).toContain('{% liquid\n    assign a = "x"\n  %}');
    });

    it('keeps a literal list of items in the JSON editor, with the switch to Data available', () => {
      renderMapper(
        'name: mapper\ntype: data.map\nitems:\n  - id: 1\nwith:\n  fields:\n    id: x\n'
      );
      expect(screen.getByTestId('workflowStepConfigField-items')).toHaveAttribute(
        'data-language',
        'json'
      );
      expect(screen.getByTestId('workflowStepConfigField-items-source-data')).toBeInTheDocument();
    });
  });

  describe('choosing how to write a value', () => {
    const loop = (extra: string) =>
      renderPanel({
        stepType: 'while',
        initialFragment: `name: w\ntype: while\ncondition: x\n${extra}steps:\n  - name: a\n    type: console\n    with:\n      message: hi\n`,
      });
    const group = 'workflowStepConfigField-max-iterations-variantGroup';
    const way = (index: number) => screen.getByTestId(`${group}-variant-variant-${index}`);
    const isChosen = (element: HTMLElement) => element.getAttribute('aria-pressed') === 'true';
    const lastFragment = (spy: jest.Mock) => spy.mock.calls[spy.mock.calls.length - 1][0] as string;

    it('shows the way a stored value is written, from the value', () => {
      loop('max-iterations: 10\n');
      expect(isChosen(way(0))).toBe(true);
      expect(screen.getByTestId('workflowStepConfigField-max-iterations')).toHaveValue(10);
    });

    it('infers the object way from a stored object, and shows its fields', () => {
      loop('max-iterations:\n  limit: 5\n  on-limit: fail\n');
      expect(isChosen(way(1))).toBe(true);
      expect(screen.getByTestId('workflowStepConfigField-max-iterations.limit')).toHaveValue(5);
    });

    it('asks before replacing a value, and keeps it on Cancel', () => {
      const { onFragmentChange } = loop('max-iterations: 10\n');
      fireEvent.click(way(1));
      const modal = screen.getByTestId(`${group}-confirm`);
      expect(modal).toHaveTextContent('Replace current value?');
      expect(modal).toHaveTextContent('Switching to "Limit + behavior" replaces it');
      fireEvent.click(within(modal).getByText('Cancel'));
      expect(screen.queryByTestId(`${group}-confirm`)).not.toBeInTheDocument();
      expect(isChosen(way(0))).toBe(true);
      expect(
        onFragmentChange.mock.calls.every(([f]) => /max-iterations: 10/.test(f as string))
      ).toBe(true);
    });

    it('replaces the value on Switch, then writes the new way’s fields', () => {
      const { onFragmentChange } = loop('max-iterations: 10\n');
      fireEvent.click(way(1));
      fireEvent.click(within(screen.getByTestId(`${group}-confirm`)).getByText('Switch'));
      expect(isChosen(way(1))).toBe(true);
      expect(lastFragment(onFragmentChange)).not.toMatch(/max-iterations/);

      fireEvent.change(screen.getByTestId('workflowStepConfigField-max-iterations.limit'), {
        target: { value: '5' },
      });
      expect(lastFragment(onFragmentChange)).toMatch(/max-iterations:\s*\n\s+limit: 5/);
    });

    it('switches without asking when there is nothing to replace', () => {
      loop('');
      fireEvent.click(screen.getByTestId('workflowStepConfigAddOptionalField'));
      fireEvent.click(screen.getByTestId('workflowStepConfigAddOptionalOption-max-iterations'));
      expect(isChosen(way(0))).toBe(true);
      fireEvent.click(way(1));
      expect(screen.queryByTestId(`${group}-confirm`)).not.toBeInTheDocument();
      expect(isChosen(way(1))).toBe(true);
      expect(
        screen.getByTestId('workflowStepConfigField-max-iterations.limit')
      ).toBeInTheDocument();
    });

    it('offers no references for the fixed-only fields of either way', () => {
      loop('max-iterations:\n  limit: 5\n  on-limit: fail\n');
      const limit = screen.getByTestId('workflowStepConfigField-max-iterations.limit');
      const row = limit.closest('.workflowStepConfigFieldRow') as HTMLElement;
      expect(
        within(row).queryByTestId('workflowStepConfigField-max-iterations.limit-source-data')
      ).not.toBeInTheDocument();
    });

    it('shows SetAlertsStatus as a choice between by IDs and by query', () => {
      renderPanel({
        stepType: 'kibana.SetAlertsStatus',
        connectors: [SET_ALERTS_STATUS_CONTRACT as unknown as ConnectorContractUnion],
        initialFragment:
          'name: s\ntype: kibana.SetAlertsStatus\nwith:\n  status: closed\n  signal_ids:\n    - abc\n',
      });
      const withGroup = 'workflowStepConfigField-with-variantGroup';
      expect(
        screen.getByTestId(`${withGroup}-variant-variant-0`).getAttribute('aria-pressed')
      ).toBe('true');
      expect(screen.getByTestId('workflowStepConfigField-with.signal_ids')).toHaveTextContent(
        'abc'
      );
      expect(screen.queryByTestId('workflowStepConfigField-with.query')).not.toBeInTheDocument();
      expect(screen.getByText('Query')).toBeInTheDocument();
    });

    describe('when each way is named by a `type`', () => {
      // Shaped like the Censys targets: the `type` of a way is a literal only that way accepts.
      const targetConnector = {
        type: 'target',
        hasConnectorId: false,
        paramsSchema: z.discriminatedUnion('type', [
          z.object({ type: z.literal('host'), host: z.string() }),
          z.object({ type: z.literal('webproperty'), hostname: z.string(), port: z.number() }),
          z.object({ type: z.literal('certificate'), certificate: z.string() }),
        ]),
        outputSchema: z.unknown(),
        summary: null,
        description: null,
      } as unknown as ConnectorContractUnion;
      const target = (extra = '') =>
        renderPanel({
          stepType: 'target',
          connectors: [targetConnector],
          initialFragment: `name: t\ntype: target\n${extra}`,
        });
      const targetGroup = 'workflowStepConfigField-with-variantGroup';
      const targetWay = (index: number) =>
        screen.getByTestId(`${targetGroup}-variant-variant-${index}`);

      it('labels the ways by their `type`', () => {
        target();
        expect([0, 1, 2].map((index) => targetWay(index).textContent?.trim())).toEqual([
          'host',
          'webproperty',
          'certificate',
        ]);
      });

      it('writes the `type` when a way is chosen, without asking to replace anything', () => {
        const { onFragmentChange } = target();
        fireEvent.click(targetWay(2));
        expect(screen.queryByTestId(`${targetGroup}-confirm`)).not.toBeInTheDocument();
        expect(lastFragment(onFragmentChange)).toMatch(/type: certificate/);
        expect(targetWay(2).getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByTestId('workflowStepConfigField-with.certificate')).toBeInTheDocument();
      });

      it('stays on the chosen way once its `type` is the only thing written', () => {
        target('with:\n  type: webproperty\n');
        expect(targetWay(1).getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByTestId('workflowStepConfigField-with.hostname')).toBeInTheDocument();
        // Only the `type` is there, so switching has nothing to replace.
        fireEvent.click(targetWay(0));
        expect(screen.queryByTestId(`${targetGroup}-confirm`)).not.toBeInTheDocument();
        expect(targetWay(0).getAttribute('aria-pressed')).toBe('true');
      });
    });
  });
});
