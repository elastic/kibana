/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { SessionFacts, SESSION_FACTS_TEST_IDS as IDS } from './session_facts';

describe('SessionFacts', () => {
  it('shows who asked, the prompt, the model use and the reach from the summary', () => {
    render(
      <SessionFacts
        facts={{
          sources: ['endpoint', 'claude_code'],
          requesterEmail: 'avery@example.org',
          firstPrompt: 'Fix the build',
          models: ['claude-sonnet-5-5'],
          requests: 4,
          inputTokens: 1830,
          outputTokens: 189,
          filesOutside: 4,
          networkDestinations: 3,
        }}
      />
    );
    expect(screen.getByTestId(IDS.prompt)).toHaveTextContent('Fix the build');
    expect(screen.getByTestId(IDS.requester)).toHaveTextContent('Asked by avery@example.org');
    expect(screen.getByTestId(IDS.model)).toHaveTextContent(
      '4 requests · claude-sonnet-5-5 · 2,019 tokens'
    );
    expect(screen.getByTestId(IDS.reach)).toHaveTextContent(
      '4 files outside the working directory · 3 network destinations'
    );
  });

  it('says the vendor sent no prompt text, and that the account was not reported, with no empty lines', () => {
    render(<SessionFacts facts={{ sources: ['claude_code'], models: [], requests: 0 }} />);
    expect(screen.getByTestId(IDS.noPrompt)).toHaveTextContent(
      'Prompt text not sent by the vendor'
    );
    expect(screen.getByTestId(IDS.requester)).toHaveTextContent(
      'Account not reported by the vendor'
    );
    expect(screen.queryByTestId(IDS.model)).toBeNull();
    expect(screen.queryByTestId(IDS.reach)).toBeNull();
  });

  it('says there is no vendor telemetry when only Defend saw the session', () => {
    render(<SessionFacts facts={{ sources: ['endpoint'], models: [], requests: 0 }} />);
    expect(screen.getByTestId(IDS.noPrompt)).toHaveTextContent(
      'No vendor telemetry for this session'
    );
  });
});
