/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import {
  NIGHTSHIFT_ASSISTANT_AGENT_ID,
  NIGHTSHIFT_INVESTIGATION_AGENT_ID,
} from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';
import { useAskNightshiftMessage } from './use_ask_nightshift';

jest.mock('../../../hooks/use_kibana');

const mockUseKibana = useKibana as jest.MockedFunction<typeof useKibana>;

const setAgentBuilder = (agentBuilder: unknown) =>
  mockUseKibana.mockReturnValue({ services: { agentBuilder } } as unknown as ReturnType<
    typeof useKibana
  >);

describe('useAskNightshiftMessage', () => {
  it('opens the assistant, which has the skills, when it is installed', async () => {
    const openChat = jest.fn();
    const get = jest.fn().mockResolvedValue({ id: NIGHTSHIFT_ASSISTANT_AGENT_ID });
    setAgentBuilder({ openChat, agents: { get } });
    const { result } = renderHook(() => useAskNightshiftMessage());
    await waitFor(() => {
      result.current?.('Help me update wiki');
      expect(openChat).toHaveBeenLastCalledWith(
        expect.objectContaining({
          agentId: NIGHTSHIFT_ASSISTANT_AGENT_ID,
          autoSendInitialMessage: false,
          initialMessage: 'Help me update wiki',
        })
      );
    });
    expect(get).toHaveBeenCalledWith(NIGHTSHIFT_ASSISTANT_AGENT_ID);
  });

  it('falls back to the investigator when the assistant is not installed', async () => {
    const openChat = jest.fn();
    const get = jest.fn().mockRejectedValue(new Error('404'));
    setAgentBuilder({ openChat, agents: { get } });
    const { result } = renderHook(() => useAskNightshiftMessage());
    await waitFor(() => expect(get).toHaveBeenCalled());
    await Promise.resolve();
    result.current?.('Help me');
    expect(openChat).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: NIGHTSHIFT_INVESTIGATION_AGENT_ID })
    );
  });

  it('is undefined without Agent Builder', () => {
    setAgentBuilder(undefined);
    const { result } = renderHook(() => useAskNightshiftMessage());
    expect(result.current).toBeUndefined();
  });
});
