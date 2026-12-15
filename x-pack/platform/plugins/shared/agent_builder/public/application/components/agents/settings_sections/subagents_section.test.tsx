/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { EuiProvider } from '@elastic/eui';
import { FormProvider, useForm } from 'react-hook-form';
import type { UseFormReturn } from 'react-hook-form';
import { SubagentsSection } from './subagents_section';

jest.mock('../../../hooks/agents/use_agents', () => ({
  useAgentBuilderAgents: () => ({ agents: [] }),
}));

interface FormValues {
  configuration: { subagent_ids: string[] };
}

let form: UseFormReturn<FormValues>;

const TestForm: React.FC = () => {
  form = useForm<FormValues>({ defaultValues: { configuration: { subagent_ids: [] } } });
  return (
    <FormProvider {...form}>
      <SubagentsSection agentId="my-agent" />
    </FormProvider>
  );
};

const renderSection = () =>
  render(
    <EuiProvider>
      <IntlProvider locale="en">
        <TestForm />
      </IntlProvider>
    </EuiProvider>
  );

describe('SubagentsSection', () => {
  it('starts switched off with no subagents and hides the picker', () => {
    renderSection();

    expect(screen.getByTestId('subagentsEnableSwitch')).not.toBeChecked();
    expect(screen.queryByTestId('subagentsPicker')).not.toBeInTheDocument();
  });

  // The full-page form mounts the section before the agent loads, then fills the form with reset().
  it('switches on when subagents arrive after mount', () => {
    renderSection();

    act(() => {
      form.reset({ configuration: { subagent_ids: ['_self'] } });
    });

    expect(screen.getByTestId('subagentsEnableSwitch')).toBeChecked();
    expect(screen.getByTestId('subagentsPicker')).toBeInTheDocument();
  });
});
