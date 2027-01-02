/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCommentList } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import moment from 'moment-timezone';

import { getFormattedComments } from './ui.helpers';
import { getCommentsArrayMock } from '@kbn/lists-plugin/common/schemas/types/comment.mock';

jest.mock('../../common/lib/kibana', () => ({
  useKibana: () => ({ services: { http: { basePath: { serverBasePath: '/base' } } } }),
}));

jest.mock('uuid', () => ({
  v4: jest.fn().mockReturnValue('123'),
}));

describe('Exception helpers', () => {
  beforeEach(() => {
    moment.tz.setDefault('UTC');
  });

  afterEach(() => {
    moment.tz.setDefault('Browser');
  });

  describe('#getFormattedComments', () => {
    test('it returns formatted comment object with username and timestamp', () => {
      const payload = getCommentsArrayMock();
      const result = getFormattedComments(payload);

      expect(result[0].username).toEqual('some user');
      expect(result[0].timestamp).toEqual('on Apr 20th 2020 @ 15:25:31');
    });

    test('it returns formatted timeline icon with comment users initial', () => {
      const payload = getCommentsArrayMock();
      const result = getFormattedComments(payload);

      render(<EuiCommentList comments={[{ ...result[0], actions: undefined }]} />);

      expect(screen.getByText('SU')).toBeInTheDocument();
    });

    test('links only to the AlertZero investigation in the original space', () => {
      const [payload] = getCommentsArrayMock();
      const investigation = '/s/tuning-test/app/alertzero?selectedConversationId=investigation-1';
      const proposal = `${investigation}&selectedProposalId=proposal-1`;
      const [result] = getFormattedComments([
        {
          ...payload,
          comment: `Investigation: ${investigation}\nProposal: ${proposal}\nhttps://example.test/`,
        },
      ]);
      const { container } = render(<>{result.children}</>);

      expect(screen.getByRole('link', { name: 'Investigation' })).toHaveAttribute(
        'href',
        `/base${investigation}`
      );
      expect(screen.getAllByRole('link')).toHaveLength(1);
      expect(container).toHaveTextContent(`Proposal: ${proposal}`);
      expect(container).toHaveTextContent('https://example.test/');
    });

    test('it returns comment text', () => {
      const payload = getCommentsArrayMock();
      const result = getFormattedComments(payload);

      render(<>{result[0].children}</>);

      expect(screen.getByText('some old comment')).toBeInTheDocument();
    });
  });
});
