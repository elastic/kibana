/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { ConversationOriginType } from '@kbn/agent-builder-common';
import moment from 'moment';
import { i18n } from '@kbn/i18n';
import { AuthorHeader, formatMessageTime } from './author_header';

describe('AuthorHeader', () => {
  const startedAt = '2026-01-01T13:00:00.000Z';

  it('renders the author name and Slack origin', () => {
    const { container } = render(
      <AuthorHeader
        startedAt={startedAt}
        name="Jane Doe"
        origin={{ type: ConversationOriginType.Slack }}
      />
    );

    expect(screen.getByText('Jane Doe')).toBeInTheDocument();
    expect(screen.getByText('via Slack')).toBeInTheDocument();
    expect(container).toHaveTextContent('·');
  });

  it('does not render author attribution when no name is available', () => {
    const { container } = render(<AuthorHeader startedAt={startedAt} />);

    expect(container.querySelector('strong')).not.toBeInTheDocument();
    expect(container).not.toHaveTextContent('·');
  });

  it('does not render a leading separator before Slack origin when there is no author name', () => {
    const { container } = render(
      <AuthorHeader startedAt={startedAt} origin={{ type: ConversationOriginType.Slack }} />
    );

    expect(container.textContent?.trim().startsWith('·')).toBe(false);
    expect(screen.getByText('via Slack')).toBeInTheDocument();
    expect(container).toHaveTextContent('·');
  });

  it('renders the agent badge alongside the agent name', () => {
    render(<AuthorHeader startedAt={startedAt} name="Custom Agent" showAgentBadge />);

    expect(screen.getByText('Custom Agent')).toBeInTheDocument();
    expect(screen.getByText('Agent')).toBeInTheDocument();
  });

  it('renders the origin for agent messages', () => {
    render(
      <AuthorHeader
        startedAt={startedAt}
        name="Custom Agent"
        showAgentBadge
        origin={{ type: ConversationOriginType.Slack }}
      />
    );

    expect(screen.getByText('Custom Agent')).toBeInTheDocument();
    expect(screen.getByText('Agent')).toBeInTheDocument();
    expect(screen.getByText('via Slack')).toBeInTheDocument();
  });

  it('renders the label between the name and the time', () => {
    const { container } = render(
      <AuthorHeader startedAt={startedAt} name="Jane Doe" label="Text Note" />
    );

    expect(screen.getByText('Text Note')).toBeInTheDocument();
    expect(container.textContent).toMatch(/^Jane Doe·Text Note·/);
  });

  it('does not render the agent badge for user authors', () => {
    render(<AuthorHeader startedAt={startedAt} name="Jane Doe" />);

    expect(screen.queryByText('Agent')).not.toBeInTheDocument();
  });

  it('does not render a time or trailing separator when startedAt is omitted', () => {
    const { container } = render(<AuthorHeader name="Jane Doe" />);

    expect(screen.getByText('Jane Doe')).toBeInTheDocument();
    expect(container).not.toHaveTextContent('·');
  });

  describe('formatMessageTime', () => {
    it('says "Today at" for a time today', () => {
      expect(formatMessageTime(moment().hour(10).minute(48).toISOString())).toBe(
        'Today at 10:48 AM'
      );
    });

    it('says "Yesterday at" for a time yesterday', () => {
      expect(formatMessageTime(moment().subtract(1, 'day').hour(16).minute(32).toISOString())).toBe(
        'Yesterday at 04:32 PM'
      );
    });

    it('adds the year for a message from another year', () => {
      expect(formatMessageTime(moment('2019-11-29T16:32:00').toISOString())).toBe(
        'Nov 29, 2019 at 04:32 PM'
      );
    });

    it('keeps the 24-hour clock of a locale that uses it', () => {
      moment.defineLocale('en-24h', {
        parentLocale: 'en',
        longDateFormat: {
          LT: 'HH:mm',
          LTS: 'HH:mm:ss',
          L: 'DD/MM/YYYY',
          LL: 'D MMMM YYYY',
          LLL: 'D MMMM YYYY HH:mm',
          LLLL: 'dddd, D MMMM YYYY HH:mm',
        },
      });
      moment.locale('en');
      jest.spyOn(i18n, 'getLocale').mockReturnValue('en-24h');

      expect(formatMessageTime(moment().hour(16).minute(32).toISOString())).toBe('Today at 16:32');

      jest.restoreAllMocks();
      moment.updateLocale('en-24h', null);
    });

    it('shows the date without the year for older messages of this year', () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00'));

      expect(formatMessageTime(moment('2026-03-04T16:32:00').toISOString())).toBe(
        'Mar 4th at 04:32 PM'
      );

      jest.useRealTimers();
    });
  });
});
