/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryHistory } from 'history';
import { chromeServiceMock } from '@kbn/core-chrome-browser-mocks';
import { Router } from '@kbn/shared-ux-router';
import { HOME_PATHS } from '../../../common/constants';
import { renderWithHomeContext } from '../../test_utils';
import { MULTIMODAL_DEMO, RAG_DEMO } from './reference_app_demos';
import { ReferenceAppWizard } from './reference_app_wizard';

const [MULTIMODAL_HINT] = MULTIMODAL_DEMO.thingsToTry;
const [RAG_HINT] = RAG_DEMO.thingsToTry;

const renderWizard = () => {
  const history = createMemoryHistory({ initialEntries: [HOME_PATHS.sampleApp] });
  return renderWithHomeContext(
    <Router history={history}>
      <ReferenceAppWizard />
    </Router>,
    { services: { chrome: chromeServiceMock.createStartContract() } }
  );
};

describe('ReferenceAppWizard', () => {
  it('updates the setup commands and explore step when another demo is selected', async () => {
    renderWizard();
    const setupCommands = () => screen.getByTestId('elasticsearchHomeReferenceAppSetupCommands');
    const makeItYours = () => screen.getByTestId('elasticsearchHomeReferenceAppMakeItYours');

    expect(setupCommands()).toHaveTextContent(`cd ${MULTIMODAL_DEMO.directory}`);
    expect(makeItYours()).toHaveTextContent(MULTIMODAL_DEMO.readmePath);
    expect(screen.getByText(MULTIMODAL_HINT)).toBeInTheDocument();

    await userEvent.click(screen.getByTestId(`elasticsearchHomeReferenceAppDemo-${RAG_DEMO.id}`));

    expect(setupCommands()).toHaveTextContent(`cd ${RAG_DEMO.directory}`);
    expect(makeItYours()).toHaveTextContent(RAG_DEMO.readmePath);
    expect(screen.getByText(RAG_HINT)).toBeInTheDocument();
    expect(screen.queryByText(MULTIMODAL_HINT)).not.toBeInTheDocument();
  });
});
