/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { FormProvider, useForm, useWatch } from 'react-hook-form';
import { act, render, screen } from '@testing-library/react';
import type { SpacesData } from '@kbn/spaces-plugin/public';
import { SpaceSelector } from './spaces_select';

interface FormValues {
  agentPolicyId: string;
  spaces: string[];
}

const agentPolicies = [
  { id: 'policy-default', name: 'Default policy', spaceIds: ['default'] },
  { id: 'policy-other', name: 'Other policy', spaceIds: ['other'] },
];

let resolveSpacesData: (spacesData: SpacesData) => void;
let spacesContext: { spacesDataPromise: Promise<SpacesData> };

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({ services: { spaces: { ui: { useSpaces: () => spacesContext } } } }),
}));

jest.mock('react-redux-v7', () => ({
  ...jest.requireActual('react-redux-v7'),
  useSelector: () => ({ data: agentPolicies }),
}));

const spacesData = {
  spacesMap: new Map([
    ['default', { id: 'default', name: 'Default' }],
    ['other', { id: 'other', name: 'Other' }],
  ]),
} as unknown as SpacesData;

let selectPolicy: (policyId: string) => void;
let forceRerender: () => void;

const SelectedSpaces = () => {
  const spaces = useWatch<FormValues, 'spaces'>({ name: 'spaces' });
  return <div data-test-subj="selectedSpaces">{spaces.join(',')}</div>;
};

const Harness = () => {
  const form = useForm<FormValues>({ defaultValues: { agentPolicyId: '', spaces: [] } });
  const [, setRenderCount] = useState(0);
  selectPolicy = (policyId) => form.setValue('agentPolicyId', policyId);
  forceRerender = () => setRenderCount((count) => count + 1);
  return (
    <FormProvider {...form}>
      <SpaceSelector<FormValues> helpText="help" />
      <SelectedSpaces />
    </FormProvider>
  );
};

describe('SpaceSelector', () => {
  beforeEach(() => {
    spacesContext = {
      spacesDataPromise: new Promise<SpacesData>((resolve) => {
        resolveSpacesData = resolve;
      }),
    };
  });

  it('applies the policy spaces when the spaces data resolves after a re-render', async () => {
    render(<Harness />);

    act(() => selectPolicy('policy-default'));
    act(() => forceRerender());
    await act(async () => resolveSpacesData(spacesData));

    expect(screen.getByTestId('selectedSpaces')).toHaveTextContent('default');
  });

  it('applies the new policy spaces when the selected policy changes', async () => {
    render(<Harness />);
    await act(async () => resolveSpacesData(spacesData));

    act(() => selectPolicy('policy-default'));
    expect(screen.getByTestId('selectedSpaces')).toHaveTextContent('default');

    act(() => selectPolicy('policy-other'));
    expect(screen.getByTestId('selectedSpaces')).toHaveTextContent('other');
  });
});
