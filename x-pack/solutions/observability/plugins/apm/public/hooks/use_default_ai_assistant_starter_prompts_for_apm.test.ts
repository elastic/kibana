/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { useDefaultAiAssistantStarterPromptsForAPM } from './use_default_ai_assistant_starter_prompts_for_apm';

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: jest.fn(),
}));

const setScreenContext = jest.fn();

const getScreenDescription = (
  props: Parameters<typeof useDefaultAiAssistantStarterPromptsForAPM>[0]
): string => {
  renderHook(() => useDefaultAiAssistantStarterPromptsForAPM(props));
  return setScreenContext.mock.calls[0][0].screenDescription;
};

describe('useDefaultAiAssistantStarterPromptsForAPM', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useKibana).mockReturnValue({
      services: { observabilityAIAssistant: { service: { setScreenContext } } },
    } as unknown as ReturnType<typeof useKibana>);
  });

  it('does not mention the APM integration when it has not been checked', () => {
    expect(getScreenDescription({ hasApmData: true, hasApmIntegrations: undefined })).toBe(
      'The user has APM data.'
    );
  });

  it('mentions whether the APM integration is installed once it is known', () => {
    expect(getScreenDescription({ hasApmData: false, hasApmIntegrations: true })).toBe(
      'The user does not have APM data. The user has the APM integration installed.'
    );
  });

  it('describes a user without APM data and without the APM integration', () => {
    expect(getScreenDescription({ hasApmData: false, hasApmIntegrations: false })).toBe(
      'The user does not have APM data. The user does not have the APM integration installed.'
    );
  });
});
