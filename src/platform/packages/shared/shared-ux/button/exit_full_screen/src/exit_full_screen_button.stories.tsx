/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import {
  ExitFullScreenButtonStorybookMock,
  type ExitFullScreenButtonStorybookParams,
} from '../mocks';

import { ExitFullScreenButtonProvider } from './services';
import { ExitFullScreenButton as Component } from './exit_full_screen_button';

import mdx from '../README.mdx';

export default {
  title: 'Button/Exit Full Screen Button',
  description:
    'A button that floats over the plugin workspace and allows one to exit "full screen" mode.',
  parameters: {
    docs: {
      page: mdx,
    },
  },
};

const mock = new ExitFullScreenButtonStorybookMock();
// Created once, so that re-rendering the story doesn't announce full screen mode again
const services = mock.getServices();

export const ExitFullScreenButton = {
  render: (params: ExitFullScreenButtonStorybookParams) => {
    return (
      <ExitFullScreenButtonProvider {...services}>
        <Component {...mock.getProps(params)} />
      </ExitFullScreenButtonProvider>
    );
  },

  argTypes: mock.getArgumentTypes(),
};
