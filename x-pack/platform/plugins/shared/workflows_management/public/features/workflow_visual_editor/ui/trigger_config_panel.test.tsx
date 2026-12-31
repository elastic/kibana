/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import { TriggerConfigPanel } from './trigger_config_panel';
import { triggerSchemas } from '../../../trigger_schemas';

jest.mock('@kbn/code-editor', () => {
  return {
    CodeEditor: (props: {
      value: string;
      onChange?: (v: string) => void;
      dataTestSubj?: string;
      'aria-label'?: string;
    }) => (
      <textarea
        data-test-subj={props.dataTestSubj ?? 'mocked-code-editor'}
        aria-label={props['aria-label']}
        value={props.value}
        onChange={(e) => props.onChange?.(e.target.value)}
      />
    ),
  };
});

jest.mock('@kbn/monaco', () => ({ YAML_LANG_ID: 'yaml' }));
jest.mock('@kbn/workflows-ui', () => ({
  workflowsEditorChromeOverrides: {},
  ensureWorkflowGraphEuiIcons: jest.fn(),
  resolveNodeChipStyle: () => ({
    background: 'bg-accent',
    border: 'border-accent',
    iconColor: 'text-accent',
    isBrand: false,
  }),
}));
jest.mock('../../../shared/ui/step_icons/step_icon', () => ({
  StepIcon: ({ iconColor }: { iconColor?: string }) => (
    <span data-test-subj="mocked-step-icon" data-icon-color={iconColor} />
  ),
}));

const mockFormShare = {
  isEnabled: true,
  workflowId: 'wf-1' as string | undefined,
  serviceAccountId: undefined,
  canShare: false,
  savedFormId: undefined as string | undefined,
  status: undefined,
  openShare: jest.fn(),
};
jest.mock('../../share_form', () => ({
  useFormShare: () => mockFormShare,
  WorkflowFormShareModal: ({ variant, formId }: { variant?: string; formId: string }) => (
    <div data-test-subj="mockFormShareSettings" data-variant={variant} data-form-id={formId} />
  ),
}));

const renderPanel = (overrides: Partial<React.ComponentProps<typeof TriggerConfigPanel>> = {}) => {
  const onFragmentChange = jest.fn();
  const onClose = jest.fn();
  const onRevert = jest.fn();
  render(
    <I18nProvider>
      <TriggerConfigPanel
        mode="edit"
        triggerType="manual"
        triggerLabel="Manual"
        initialFragment="type: manual\n"
        onFragmentChange={onFragmentChange}
        onClose={onClose}
        onRevert={onRevert}
        {...overrides}
      />
    </I18nProvider>
  );
  const lastFragment = () =>
    onFragmentChange.mock.calls[onFragmentChange.mock.calls.length - 1]?.[0] as string | undefined;
  return { onFragmentChange, onClose, onRevert, lastFragment };
};

describe('TriggerConfigPanel', () => {
  it('renders Form / YAML tabs and the accent-colored header icon', () => {
    renderPanel();
    expect(screen.getByTestId('workflowTriggerConfigPanelTitle')).toHaveTextContent('Manual');
    expect(screen.getByTestId('workflowTriggerConfigPanelTabs')).toBeInTheDocument();
    expect(screen.getByTestId('workflowTriggerConfigPanelInputs')).toBeInTheDocument();
    expect(screen.getByTestId('workflowTriggerConfigInput-empty')).toBeInTheDocument();
    expect(
      screen.queryByTestId('workflowTriggerConfigPanelAccordion-inputs')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('mocked-step-icon')).toHaveAttribute(
      'data-icon-color',
      'text-accent'
    );
  });

  it('applies a manual input as JSON-Schema-shaped inputs as soon as it is added', () => {
    const { lastFragment } = renderPanel();
    fireEvent.click(screen.getByTestId('workflowTriggerConfigInput-add'));
    fireEvent.change(screen.getByTestId(/workflowTriggerConfigInput-name-/), {
      target: { value: 'environment' },
    });

    const fragment = lastFragment() as string;
    expect(fragment).toContain('type: manual');
    expect(fragment).toContain('environment');
    expect(fragment).toContain('properties');
    expect(fragment).toContain('string');
  });

  it('shows the input form, not the raw schema editor, for a legacy input of type array', () => {
    renderPanel({
      initialFragment:
        'type: manual\ninputs:\n  - name: ids\n    type: array\n    default:\n      - a\n      - b\n',
    });

    expect(screen.getAllByTestId(/^workflowTriggerConfigInput-name-/)).toHaveLength(1);
    expect(screen.queryByTestId('workflowTriggerConfigPanelInputsSchema')).not.toBeInTheDocument();
  });

  describe('form trigger', () => {
    const formFragment = 'type: form\nid: default\ntitle: Report a bug\n';
    beforeEach(() => {
      jest.spyOn(triggerSchemas, 'getTriggerSchemaOptions').mockReturnValue({
        includeFormTrigger: true,
      });
    });
    afterEach(() => {
      jest.restoreAllMocks();
      mockFormShare.canShare = false;
      mockFormShare.savedFormId = undefined;
      mockFormShare.isEnabled = true;
    });

    it('shows sharing above the title and the questions of the form', () => {
      renderPanel({ triggerType: 'form', triggerLabel: 'Form', initialFragment: formFragment });
      const sharing = screen.getByTestId('workflowTriggerConfigFormSharing');
      const title = screen.getByTestId('workflowTriggerConfigPageTitle');
      expect(title).toHaveValue('Report a bug');
      expect(sharing.compareDocumentPosition(title)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('asks to save before sharing a form that is not saved', () => {
      renderPanel({ triggerType: 'form', triggerLabel: 'Form', initialFragment: formFragment });
      expect(screen.getByTestId('workflowTriggerConfigFormSaveFirst')).toBeInTheDocument();
      expect(screen.queryByTestId('mockFormShareSettings')).not.toBeInTheDocument();
    });

    it('shows the sharing settings inline for a saved form', () => {
      mockFormShare.canShare = true;
      mockFormShare.savedFormId = 'default';
      renderPanel({ triggerType: 'form', triggerLabel: 'Form', initialFragment: formFragment });
      const settings = screen.getByTestId('mockFormShareSettings');
      expect(settings).toHaveAttribute('data-variant', 'panel');
      expect(settings).toHaveAttribute('data-form-id', 'default');
    });

    it('hides sharing when workflow forms are off', () => {
      mockFormShare.isEnabled = false;
      renderPanel({ triggerType: 'form', triggerLabel: 'Form', initialFragment: formFragment });
      expect(screen.queryByTestId('workflowTriggerConfigFormSharing')).not.toBeInTheDocument();
    });
  });

  it('does not render an input builder for alert triggers', () => {
    renderPanel({
      triggerType: 'alert',
      triggerLabel: 'Alert',
      initialFragment: 'type: alert\n',
    });
    expect(screen.queryByTestId('workflowTriggerConfigPanelInputs')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflowTriggerConfigPanelAlertInfo')).toBeInTheDocument();
  });

  it('applies the scheduled interval as it is edited', () => {
    const { lastFragment } = renderPanel({
      triggerType: 'scheduled',
      triggerLabel: 'Scheduled',
      initialFragment: 'type: scheduled\nwith:\n  every: 5m\n',
    });
    expect(screen.getByTestId('workflowTriggerConfigPanelEvery')).toHaveValue('5m');
    fireEvent.change(screen.getByTestId('workflowTriggerConfigPanelEvery'), {
      target: { value: '15m' },
    });
    expect(lastFragment()).toContain('15m');
  });

  it('applies YAML tab edits', () => {
    const { lastFragment } = renderPanel();
    fireEvent.click(screen.getByTestId('workflowTriggerConfigPanelView-yaml'));
    fireEvent.change(screen.getByTestId('workflowTriggerConfigPanelYaml'), {
      target: {
        value: 'type: manual\ninputs:\n  - name: dry_run\n    type: boolean\n    default: true\n',
      },
    });
    expect(lastFragment()).toContain('dry_run');
  });

  it('keeps the panel while an input is typed in the YAML tab, from its name to its type', () => {
    const { lastFragment } = renderPanel();
    fireEvent.click(screen.getByTestId('workflowTriggerConfigPanelView-yaml'));
    const typed = 'type: manual\ninputs:\n  type: object\n  properties:\n    input_1:';

    // `input_1:` is a property with no schema yet, which every keystroke up to its type passes through.
    fireEvent.change(screen.getByTestId('workflowTriggerConfigPanelYaml'), {
      target: { value: typed },
    });
    expect(screen.getByTestId('workflowTriggerConfigPanelYaml')).toHaveValue(typed);
    expect(lastFragment()).toContain('input_1');

    fireEvent.change(screen.getByTestId('workflowTriggerConfigPanelYaml'), {
      target: { value: `${typed}\n      type: number` },
    });
    expect(lastFragment()).toContain('type: number');
  });

  it('does not apply a draft that is not valid YAML', () => {
    const { onFragmentChange } = renderPanel();
    onFragmentChange.mockClear();
    fireEvent.click(screen.getByTestId('workflowTriggerConfigPanelView-yaml'));
    fireEvent.change(screen.getByTestId('workflowTriggerConfigPanelYaml'), {
      target: { value: 'type: [manual' },
    });

    expect(onFragmentChange).not.toHaveBeenCalled();
  });

  describe('YAML that parses but cannot be read as data', () => {
    const UNRESOLVED_ALIAS = 'type: manual\nwith:\n  foo: *nope\n';

    it('shows the invalid state, not a crash, when the panel opens on it', () => {
      const { onFragmentChange } = renderPanel({ initialFragment: UNRESOLVED_ALIAS });

      expect(screen.getByTestId('workflowTriggerConfigPanelInvalid')).toHaveTextContent(
        /Unresolved alias/
      );
      expect(onFragmentChange).not.toHaveBeenCalled();
    });

    it('does not apply it when it is typed in the YAML tab', () => {
      const { onFragmentChange } = renderPanel();
      onFragmentChange.mockClear();
      fireEvent.click(screen.getByTestId('workflowTriggerConfigPanelView-yaml'));

      fireEvent.change(screen.getByTestId('workflowTriggerConfigPanelYaml'), {
        target: { value: UNRESOLVED_ALIAS },
      });

      expect(onFragmentChange).not.toHaveBeenCalled();
    });
  });

  describe('inputs the builder cannot edit', () => {
    const UNSUPPORTED =
      'type: manual\ninputs:\n  properties:\n    a:\n      anyOf:\n        - type: string\n        - type: number\n';

    it('keeps the raw editor while it is edited, even when the text is one the form could take', () => {
      renderPanel({ initialFragment: UNSUPPORTED });
      const schema = () => screen.getByTestId('workflowTriggerConfigPanelInputsSchema');

      // Clearing it to retype, and a schema with no unsupported keyword left, are mid-edit states.
      fireEvent.change(schema(), { target: { value: '' } });
      expect(schema()).toBeInTheDocument();
      fireEvent.change(schema(), { target: { value: 'properties:\n  a:\n    type: string\n' } });

      expect(schema()).toBeInTheDocument();
      expect(screen.queryByTestId('workflowTriggerConfigInput-add')).not.toBeInTheDocument();
    });

    it('shows the properties of the schema in the form once the panel goes through the YAML tab and back', () => {
      const { lastFragment } = renderPanel({ initialFragment: UNSUPPORTED });
      fireEvent.change(screen.getByTestId('workflowTriggerConfigPanelInputsSchema'), {
        target: { value: 'properties:\n  a:\n    type: string\n  b:\n    type: number\n' },
      });

      fireEvent.click(screen.getByTestId('workflowTriggerConfigPanelView-yaml'));
      fireEvent.click(screen.getByTestId('workflowTriggerConfigPanelView-form'));

      const names = screen.getAllByTestId(/^workflowTriggerConfigInput-name-/);
      expect(names.map((name) => (name as HTMLInputElement).value)).toEqual(['a', 'b']);

      // The next edit in the form starts from those properties, not from an empty list.
      fireEvent.click(screen.getByTestId('workflowTriggerConfigInput-add'));
      expect(lastFragment()).toContain('a:');
      expect(lastFragment()).toContain('b:');
    });
  });

  describe('the default value of a manual input', () => {
    const WITH_DEFAULT =
      'type: manual\ninputs:\n  properties:\n    mode:\n      type: string\n      default: fast\n';
    const tickBox = () => screen.getByRole('checkbox', { name: 'Default value' });
    const defaultText = () => screen.queryByRole('textbox', { name: 'Default value' });

    it('shows the text on the line below the checkbox, and nothing to type in while unticked', () => {
      renderPanel({ initialFragment: WITH_DEFAULT });

      expect(tickBox()).toBeChecked();
      expect(defaultText()).toHaveValue('fast');
      expect(tickBox().compareDocumentPosition(defaultText() as Node)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING
      );

      fireEvent.click(tickBox());

      expect(tickBox()).not.toBeChecked();
      expect(defaultText()).not.toBeInTheDocument();
    });

    it('leaves the text of an unticked default out of the YAML, and writes it once ticked', () => {
      const { lastFragment } = renderPanel({ initialFragment: WITH_DEFAULT });
      expect(lastFragment() ?? WITH_DEFAULT).toContain('default: fast');

      fireEvent.click(tickBox());
      expect(lastFragment()).not.toContain('default');
      expect(lastFragment()).not.toContain('fast');

      fireEvent.click(tickBox());
      expect(lastFragment()).toContain('default: fast');
    });

    it('brings back what was typed when the box is ticked again', () => {
      renderPanel({ initialFragment: WITH_DEFAULT });
      fireEvent.change(defaultText() as HTMLElement, { target: { value: 'slower' } });

      fireEvent.click(tickBox());
      fireEvent.click(tickBox());

      expect(defaultText()).toHaveValue('slower');
    });

    it('starts empty when the panel is opened again after the box was unticked', () => {
      const { lastFragment } = renderPanel({ initialFragment: WITH_DEFAULT });
      fireEvent.click(tickBox());
      const closedWith = lastFragment() as string;
      cleanup();

      // A reopened panel is built from the workflow's YAML, which has no default any more.
      renderPanel({ initialFragment: closedWith });
      expect(tickBox()).not.toBeChecked();
      fireEvent.click(tickBox());

      expect(defaultText()).toHaveValue('');
    });
  });

  describe('footer', () => {
    it('of a new trigger offers only Remove trigger', () => {
      const { onRevert } = renderPanel({ mode: 'insert' });

      expect(screen.queryByTestId('workflowTriggerConfigPanelSave')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowTriggerConfigPanelCancel')).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('workflowTriggerConfigPanelResetTrigger')
      ).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('workflowTriggerConfigPanelRemoveTrigger'));

      expect(screen.getByTestId('workflowTriggerConfigPanelRemoveTrigger')).toHaveTextContent(
        'Remove trigger'
      );
      expect(onRevert).toHaveBeenCalledTimes(1);
    });

    it('of an existing trigger offers only Reset trigger, which waits for a change', () => {
      const { onRevert } = renderPanel({
        mode: 'edit',
        triggerType: 'scheduled',
        triggerLabel: 'Scheduled',
        initialFragment: 'type: scheduled\nwith:\n  every: 5m\n',
      });
      const reset = screen.getByTestId('workflowTriggerConfigPanelResetTrigger');

      expect(screen.queryByTestId('workflowTriggerConfigPanelSave')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflowTriggerConfigPanelCancel')).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('workflowTriggerConfigPanelRemoveTrigger')
      ).not.toBeInTheDocument();
      expect(reset).toHaveTextContent('Reset trigger');
      expect(reset).toBeDisabled();

      fireEvent.change(screen.getByTestId('workflowTriggerConfigPanelEvery'), {
        target: { value: '15m' },
      });
      expect(reset).toBeEnabled();
      fireEvent.click(reset);

      expect(onRevert).toHaveBeenCalledTimes(1);
    });
  });

  describe('the close button', () => {
    it('just closes: what was edited is already applied', () => {
      const { onClose, onRevert } = renderPanel();

      fireEvent.click(screen.getByTestId('workflowTriggerConfigPanelClose'));

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onRevert).not.toHaveBeenCalled();
    });

    it('asks before throwing away a draft that is not valid YAML', () => {
      const { onClose } = renderPanel();
      fireEvent.click(screen.getByTestId('workflowTriggerConfigPanelView-yaml'));
      fireEvent.change(screen.getByTestId('workflowTriggerConfigPanelYaml'), {
        target: { value: 'type: [manual' },
      });

      fireEvent.click(screen.getByTestId('workflowTriggerConfigPanelClose'));
      expect(screen.getByTestId('workflowTriggerConfigPanelDiscardModal')).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();

      fireEvent.click(screen.getByText('Keep editing'));
      expect(
        screen.queryByTestId('workflowTriggerConfigPanelDiscardModal')
      ).not.toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId('workflowTriggerConfigPanelClose'));
      fireEvent.click(screen.getByText('Discard'));
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('read-only', () => {
    const MANUAL_WITH_INPUT =
      'type: manual\ninputs:\n  properties:\n    environment:\n      type: string\n';

    it('lists the manual inputs without add or remove controls and with inert fields', () => {
      renderPanel({ readOnly: true, initialFragment: MANUAL_WITH_INPUT });

      expect(screen.getByTestId(/workflowTriggerConfigInput-name-/)).toHaveValue('environment');
      expect(screen.getByTestId(/workflowTriggerConfigInput-name-/)).toBeDisabled();
      expect(screen.queryByTestId('workflowTriggerConfigInput-add')).not.toBeInTheDocument();
      expect(screen.queryByTestId(/workflowTriggerConfigInput-remove-/)).not.toBeInTheDocument();
    });

    it('offers no add control for a trigger with no inputs', () => {
      renderPanel({ readOnly: true });

      expect(screen.getByTestId('workflowTriggerConfigInput-empty')).toBeInTheDocument();
      expect(screen.queryByTestId('workflowTriggerConfigInput-add')).not.toBeInTheDocument();
    });

    it('disables the scheduled interval', () => {
      renderPanel({
        readOnly: true,
        triggerType: 'scheduled',
        triggerLabel: 'Scheduled',
        initialFragment: 'type: scheduled\nwith:\n  every: 5m\n',
      });

      expect(screen.getByTestId('workflowTriggerConfigPanelEvery')).toBeDisabled();
    });

    it('offers only Close in the footer and never applies anything', () => {
      const { onClose, onRevert, onFragmentChange } = renderPanel({ readOnly: true });

      expect(
        screen.queryByTestId('workflowTriggerConfigPanelResetTrigger')
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('workflowTriggerConfigPanelRemoveTrigger')
      ).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('workflowTriggerConfigPanelFooterClose'));

      expect(screen.getByTestId('workflowTriggerConfigPanelFooterClose')).toHaveTextContent(
        'Close'
      );
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onRevert).not.toHaveBeenCalled();
      expect(onFragmentChange).not.toHaveBeenCalled();
    });

    it('stays editable by default (positive control)', () => {
      renderPanel();

      expect(screen.getByTestId('workflowTriggerConfigInput-add')).toBeInTheDocument();
      expect(screen.getByTestId('workflowTriggerConfigPanelResetTrigger')).toBeInTheDocument();
    });
  });
});
