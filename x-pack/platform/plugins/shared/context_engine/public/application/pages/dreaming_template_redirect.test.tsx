/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes } from '@kbn/shared-ux-router';
import { AI_INDEX_CREATED_LOCATION_STATE } from '../ai_index_created_location_state';
import { CONTEXT_ENGINE_PATHS } from '../paths';
import { DreamingTemplateRedirect } from './dreaming_template_redirect';

const renderRedirect = () => {
  const lands: Array<{ pathname: string; state: unknown }> = [];
  render(
    <MemoryRouter initialEntries={['/ai_index/support/dreaming_template']}>
      <Routes>
        <Route
          path={CONTEXT_ENGINE_PATHS.dreamingTemplate}
          exact
          component={DreamingTemplateRedirect}
        />
        <Route
          render={({ location }) => {
            lands.push({ pathname: location.pathname, state: location.state });
            return null;
          }}
        />
      </Routes>
    </MemoryRouter>
  );
  return lands.at(-1);
};

describe('DreamingTemplateRedirect', () => {
  it('lands on the Overview, which opens the setup wizard of a new AI index', () => {
    expect(renderRedirect()).toEqual({
      pathname: '/ai_index/support',
      state: AI_INDEX_CREATED_LOCATION_STATE,
    });
  });
});
