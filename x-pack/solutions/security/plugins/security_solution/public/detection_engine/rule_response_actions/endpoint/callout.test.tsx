/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EndpointActionCallout } from './callout';
import { renderWithI18n as render } from '@kbn/test-jest-helpers';

describe('EndpointActionCallout', () => {
  describe('isolate', () => {
    it('renders insufficient privileges warning when editDisabled', () => {
      const { getByText } = render(<EndpointActionCallout command="isolate" editDisabled={true} />);
      expect(getByText('Insufficient privileges')).toBeInTheDocument();
    });

    it('renders isolation caution for isolate command', () => {
      const { queryByText, getByText } = render(
        <EndpointActionCallout command="isolate" editDisabled={false} />
      );
      expect(getByText('Proceed with caution')).toBeInTheDocument();
      expect(
        getByText(
          'Only select this option if you’re certain that you want to automatically block communication with other hosts on your network until you release this host.'
        )
      ).toBeInTheDocument();
      expect(
        queryByText(
          'Only select this option if you’re certain that you want to automatically terminate the process running on a host.'
        )
      ).not.toBeInTheDocument();
    });
  });

  describe('kill-process/suspend-process', () => {
    it('renders process caution for kill-process/suspend-process commands', () => {
      const { queryByText, getByText } = render(
        <EndpointActionCallout command="kill-process" editDisabled={false} />
      );
      expect(getByText('Proceed with caution')).toBeInTheDocument();
      expect(
        getByText(
          'Only select this option if you’re certain that you want to automatically terminate the process running on a host.'
        )
      ).toBeInTheDocument();
      expect(
        queryByText(
          'Only select this option if you’re certain that you want to automatically block communication with other hosts on your network until you release this host.'
        )
      ).not.toBeInTheDocument();
    });
  });
});
