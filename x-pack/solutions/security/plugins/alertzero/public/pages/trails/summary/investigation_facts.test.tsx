/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen, within } from '@testing-library/react';
import { TRAIL_INVESTIGATION_BOUNDS } from '@kbn/alertzero-common';
import type { TrailInvestigationEvent, TrailNode } from '@kbn/alertzero-common';
import { investigationNode, recordedInvestigationNode } from '../graph/__fixtures__/trail_fixtures';
import { renderWithProviders } from '../graph/__fixtures__/render_with_providers';
import { InvestigationFacts } from './investigation_facts';

type InvestigationDetails = Extract<TrailNode, { type: 'investigation' }>['details'];

const HOSTILE_HTML = '<img src=x onerror=alert(1)>';
const MARKDOWN_LINK = '[click me](https://evil.example/phish)';

const captured = recordedInvestigationNode('inv-1').details;
const bare = investigationNode('inv-1').details;

const renderFacts = (
  details: InvestigationDetails,
  props: { showActivity?: boolean; chatHref?: string } = {}
) => renderWithProviders(<InvestigationFacts details={details} {...props} />);

const openActivity = () => {
  const accordion = screen.getByTestId('investigationFactsActivity');
  fireEvent.click(within(accordion).getByRole('button', { name: /^Activity/ }));
};

const eventsOf = (count: number): TrailInvestigationEvent[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `event-${index + 1}`,
    kind: 'message',
    time: new Date(Date.UTC(2026, 10, 30, 12, index)).toISOString(),
    text: `text ${index + 1}`,
  }));

describe('InvestigationFacts', () => {
  describe('the stored summary', () => {
    it('is shown as text under the fixed label, with the conversation update time', () => {
      renderFacts(captured);

      expect(screen.getByTestId('investigationFactsSummaryLabel')).toHaveTextContent(
        'Written by a model and updated as notes are added'
      );
      expect(screen.getByTestId('investigationFactsSummaryText')).toHaveTextContent(
        captured.summary as string
      );
      expect(screen.getByTestId('investigationFactsUpdatedAt')).toHaveTextContent(
        /^Conversation last updated .*2026/
      );
    });

    it('says the label word for word, once', () => {
      renderFacts(captured);

      expect(screen.getAllByText('Written by a model and updated as notes are added')).toHaveLength(
        1
      );
    });

    it('leaves the label, the text and the time out when there is no summary', () => {
      renderFacts({ ...captured, summary: undefined });

      expect(screen.queryByTestId('investigationFactsSummary')).not.toBeInTheDocument();
      expect(screen.queryByTestId('investigationFactsSummaryLabel')).not.toBeInTheDocument();
      expect(screen.queryByTestId('investigationFactsUpdatedAt')).not.toBeInTheDocument();
      expect(screen.queryByText(/Written by a model/)).not.toBeInTheDocument();
    });

    it('treats an empty summary as none', () => {
      renderFacts({ ...captured, summary: '' });

      expect(screen.queryByTestId('investigationFactsSummary')).not.toBeInTheDocument();
    });

    it('leaves the time out when the update time does not parse, and keeps the summary', () => {
      renderFacts({ ...captured, updatedAt: 'not a date' });

      expect(screen.getByTestId('investigationFactsSummaryText')).toBeInTheDocument();
      expect(screen.queryByTestId('investigationFactsUpdatedAt')).not.toBeInTheDocument();
      expect(screen.queryByText(/Conversation last updated/)).not.toBeInTheDocument();
    });

    it('leaves the time out when there is none', () => {
      renderFacts({ ...captured, updatedAt: undefined });

      expect(screen.getByTestId('investigationFactsSummaryText')).toBeInTheDocument();
      expect(screen.queryByTestId('investigationFactsUpdatedAt')).not.toBeInTheDocument();
    });
  });

  describe('the affected entities', () => {
    it('lists each one as its name with its type', () => {
      renderFacts(captured);

      const section = screen.getByTestId('investigationFactsEntitiesSection');
      expect(within(section).getByText('Affected entities')).toBeInTheDocument();
      const items = within(screen.getByTestId('investigationFactsEntities')).getAllByRole(
        'listitem'
      );
      expect(items.map((item) => item.textContent)).toEqual([
        'gke-prod-cluster-billing-api-7f3a (host)',
        'liveness-probe@prod-billing-project.iam.gserviceaccount.com (user)',
      ]);
    });

    it('falls back to the id when there is no name, and shows no type when there is none', () => {
      renderFacts({
        ...captured,
        entities: [
          { id: 'host:only-an-id', type: 'host' },
          { id: 'user:nothing-else' },
          { id: 'x', name: 'only a name' },
        ],
      });

      const items = within(screen.getByTestId('investigationFactsEntities')).getAllByRole(
        'listitem'
      );
      expect(items.map((item) => item.textContent)).toEqual([
        'host:only-an-id (host)',
        'user:nothing-else',
        'only a name',
      ]);
    });

    it('leaves the section out when there are no entities, or when an entity has neither a name nor an id', () => {
      const { rerender } = renderFacts({ ...captured, entities: [] });
      expect(screen.queryByTestId('investigationFactsEntities')).not.toBeInTheDocument();
      expect(screen.queryByText('Affected entities')).not.toBeInTheDocument();

      rerender(<InvestigationFacts details={{ ...captured, entities: [{ id: '', name: '' }] }} />);
      expect(screen.queryByTestId('investigationFactsEntities')).not.toBeInTheDocument();

      rerender(<InvestigationFacts details={{ ...captured, entities: undefined }} />);
      expect(screen.queryByTestId('investigationFactsEntities')).not.toBeInTheDocument();
    });
  });

  describe('the activity', () => {
    it('is not shown without showActivity: no list, only the number of events', () => {
      renderFacts(captured);

      expect(screen.queryByTestId('investigationFactsActivity')).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('investigationFactsEvent-6492a5e0-8643-4599-a33f-2c76dc3319ba')
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('investigationFactsEventCount')).toHaveTextContent('4 events');
    });

    it('words the number of events in the singular for one', () => {
      renderFacts({ ...captured, activity: { eventCount: 1, events: eventsOf(1) } });

      expect(screen.getByTestId('investigationFactsEventCount')).toHaveTextContent(/^1 event$/);
    });

    it('is a collapsed accordion titled with the number of events', () => {
      renderFacts(captured, { showActivity: true });

      const accordion = screen.getByTestId('investigationFactsActivity');
      const button = within(accordion).getByRole('button', { name: 'Activity (4 events)' });
      expect(button).toHaveAttribute('aria-expanded', 'false');
      // The count line of the Summary is not repeated: the title carries the number.
      expect(screen.queryByTestId('investigationFactsEventCount')).not.toBeInTheDocument();
    });

    it('words the title in the singular for one event', () => {
      renderFacts(
        { ...captured, activity: { eventCount: 1, events: eventsOf(1) } },
        { showActivity: true }
      );

      expect(screen.getByRole('button', { name: 'Activity (1 event)' })).toBeInTheDocument();
    });

    it('mounts the list only after the first opening, and keeps it once opened', () => {
      renderFacts(captured, { showActivity: true });
      const eventTestId = 'investigationFactsEvent-6492a5e0-8643-4599-a33f-2c76dc3319ba';

      expect(screen.queryByTestId(eventTestId)).not.toBeInTheDocument();
      expect(screen.queryByText('Alerts in this Investigation')).not.toBeInTheDocument();

      openActivity();

      expect(screen.getByTestId(eventTestId)).toBeInTheDocument();
      expect(screen.getAllByTestId(/^investigationFactsEvent-/)).toHaveLength(4);

      // Closed again, the list stays mounted (EUI hides it).
      openActivity();
      expect(screen.getByTestId(eventTestId)).toBeInTheDocument();
    });

    it('shows, per event, its time, author, kind, text, tools and attachment type', () => {
      renderFacts(
        {
          ...captured,
          activity: {
            eventCount: 3,
            events: [
              {
                id: 'm1',
                kind: 'message',
                time: '2026-11-30T15:29:06.378Z',
                author: 'Alert Triage worker',
                text: 'Proposing to close 2 alerts.',
              },
              {
                id: 'r1',
                kind: 'agent_round',
                time: '2026-11-30T15:30:00.000Z',
                text: 'Checked the host.',
                tools: ['platform.core.search', 'security.get_alerts'],
              },
              {
                id: 'a1',
                kind: 'attachment',
                time: '2026-11-30T15:31:00.000Z',
                attachmentType: 'security.alerts',
                text: 'Alerts in this Investigation',
              },
            ],
          },
        },
        { showActivity: true }
      );
      openActivity();

      const message = screen.getByTestId('investigationFactsEvent-m1');
      expect(within(message).getByTestId('investigationFactsEventTime')).toHaveTextContent(
        /Nov 30, 2026/
      );
      expect(within(message).getByTestId('investigationFactsEventKind')).toHaveTextContent(
        /^Message$/
      );
      expect(within(message).getByTestId('investigationFactsEventAuthor')).toHaveTextContent(
        'Alert Triage worker'
      );
      expect(within(message).getByTestId('investigationFactsEventText')).toHaveTextContent(
        'Proposing to close 2 alerts.'
      );
      expect(within(message).queryByTestId('investigationFactsEventTools')).not.toBeInTheDocument();
      expect(
        within(message).queryByTestId('investigationFactsEventAttachmentType')
      ).not.toBeInTheDocument();

      const round = screen.getByTestId('investigationFactsEvent-r1');
      expect(within(round).getByTestId('investigationFactsEventKind')).toHaveTextContent(
        /^Agent round$/
      );
      expect(within(round).getByTestId('investigationFactsEventTools')).toHaveTextContent(
        'Tools: platform.core.search, security.get_alerts'
      );
      expect(within(round).queryByTestId('investigationFactsEventAuthor')).not.toBeInTheDocument();

      const attachment = screen.getByTestId('investigationFactsEvent-a1');
      expect(within(attachment).getByTestId('investigationFactsEventKind')).toHaveTextContent(
        /^Attachment$/
      );
      expect(
        within(attachment).getByTestId('investigationFactsEventAttachmentType')
      ).toHaveTextContent('Type: security.alerts');
      expect(within(attachment).getByTestId('investigationFactsEventText')).toHaveTextContent(
        'Alerts in this Investigation'
      );
    });

    it('leaves out what an event does not have: no empty text, tools or author', () => {
      renderFacts(
        {
          ...captured,
          activity: {
            eventCount: 1,
            events: [
              {
                id: 'r1',
                kind: 'agent_round',
                time: '2026-11-30T15:30:00.000Z',
                text: '',
                tools: [],
              },
            ],
          },
        },
        { showActivity: true }
      );
      openActivity();

      const round = screen.getByTestId('investigationFactsEvent-r1');
      expect(within(round).queryByTestId('investigationFactsEventText')).not.toBeInTheDocument();
      expect(within(round).queryByTestId('investigationFactsEventTools')).not.toBeInTheDocument();
      expect(within(round).queryByTestId('investigationFactsEventAuthor')).not.toBeInTheDocument();
    });

    it('shows a kind and a time this UI does not know as they are', () => {
      renderFacts(
        {
          ...captured,
          activity: {
            eventCount: 1,
            events: [
              {
                id: 'x1',
                kind: 'future_kind' as TrailInvestigationEvent['kind'],
                time: 'a while ago',
              },
            ],
          },
        },
        { showActivity: true }
      );
      openActivity();

      const event = screen.getByTestId('investigationFactsEvent-x1');
      expect(within(event).getByTestId('investigationFactsEventKind')).toHaveTextContent(
        'future_kind'
      );
      expect(within(event).getByTestId('investigationFactsEventTime')).toHaveTextContent(
        'a while ago'
      );
    });

    describe('"+N earlier"', () => {
      const { maxEvents } = TRAIL_INVESTIGATION_BOUNDS;

      it('says how many events the list does not carry: 21 recorded, 20 carried is "+1 earlier"', () => {
        renderFacts(
          { ...captured, activity: { eventCount: maxEvents + 1, events: eventsOf(maxEvents) } },
          { showActivity: true }
        );
        openActivity();

        expect(screen.getAllByTestId(/^investigationFactsEvent-/)).toHaveLength(maxEvents);
        expect(screen.getByTestId('investigationFactsEarlier')).toHaveTextContent(/^\+1 earlier$/);
        expect(screen.getByRole('button', { name: 'Activity (21 events)' })).toBeInTheDocument();
      });

      it('has no such line when every event is carried: 20 recorded, 20 carried', () => {
        renderFacts(
          { ...captured, activity: { eventCount: maxEvents, events: eventsOf(maxEvents) } },
          { showActivity: true }
        );
        openActivity();

        expect(screen.queryByTestId('investigationFactsEarlier')).not.toBeInTheDocument();
        expect(screen.queryByText(/earlier/)).not.toBeInTheDocument();
      });

      it('counts the difference, however large, with the locale grouping', () => {
        renderFacts(
          { ...captured, activity: { eventCount: 1234, events: eventsOf(maxEvents) } },
          { showActivity: true }
        );
        openActivity();

        expect(screen.getByTestId('investigationFactsEarlier')).toHaveTextContent(
          `+${(1234 - maxEvents).toLocaleString('en-US')} earlier`
        );
      });

      it('is not in the DOM before the list is opened', () => {
        renderFacts(
          { ...captured, activity: { eventCount: maxEvents + 1, events: eventsOf(maxEvents) } },
          { showActivity: true }
        );

        expect(screen.queryByTestId('investigationFactsEarlier')).not.toBeInTheDocument();
      });
    });

    it('leaves the section out when no event is recorded: no "0 events", no empty list', () => {
      const { rerender } = renderFacts(
        { ...captured, activity: { eventCount: 0, events: [] } },
        { showActivity: true }
      );
      expect(screen.queryByTestId('investigationFactsActivity')).not.toBeInTheDocument();
      expect(screen.queryByTestId('investigationFactsEventCount')).not.toBeInTheDocument();
      expect(screen.queryByText(/0 events/)).not.toBeInTheDocument();

      rerender(<InvestigationFacts details={{ ...captured, activity: undefined }} showActivity />);
      expect(screen.queryByTestId('investigationFactsActivity')).not.toBeInTheDocument();

      rerender(
        <InvestigationFacts details={{ ...captured, activity: { eventCount: 0, events: [] } }} />
      );
      expect(screen.queryByTestId('investigationFactsEventCount')).not.toBeInTheDocument();
    });
  });

  describe('when the details could not be read in full', () => {
    it('says it in one neutral line when they were not loaded, with the existing copy', () => {
      renderFacts({
        ...bare,
        summary: 'Stored summary.',
        detailsUnavailableReason: 'investigation_details_not_loaded',
      });

      const line = screen.getByTestId('investigationFactsUnavailable');
      expect(line).toHaveTextContent(
        'The details of this investigation were not loaded: only the first investigations of a trail are read.'
      );
      expect(screen.queryByTestId('investigationFactsUnavailableWarning')).not.toBeInTheDocument();
      // What the read did give stays.
      expect(screen.getByTestId('investigationFactsSummaryText')).toHaveTextContent(
        'Stored summary.'
      );
    });

    it('says it as a warning when the read failed or was refused', () => {
      renderFacts({
        ...bare,
        summary: 'Stored summary.',
        detailsUnavailableReason: 'investigation_details_unreadable',
      });

      expect(screen.getByTestId('investigationFactsUnavailable')).toHaveTextContent(
        "The investigation's details could not be read."
      );
      expect(screen.getByTestId('investigationFactsUnavailableWarning')).toBeInTheDocument();
    });

    it('treats a reason it does not know as a failed read, shown as it is', () => {
      renderFacts({
        ...bare,
        summary: 'Stored summary.',
        detailsUnavailableReason:
          'a_newer_reason' as InvestigationDetails['detailsUnavailableReason'],
      });

      expect(screen.getByTestId('investigationFactsUnavailable')).toHaveTextContent(
        'a_newer_reason'
      );
      expect(screen.getByTestId('investigationFactsUnavailableWarning')).toBeInTheDocument();
    });

    it('says nothing when the details were read', () => {
      renderFacts(captured, { showActivity: true });

      expect(screen.queryByTestId('investigationFactsUnavailable')).not.toBeInTheDocument();
    });
  });

  describe('the link to the chat', () => {
    it('is "Open in chat", a link that opens in a new tab', () => {
      renderFacts(captured, { chatHref: '/app/agent_builder/conversations/inv-1' });

      const link = screen.getByRole('link', { name: /Open in chat/ });
      expect(link).toHaveAttribute('href', '/app/agent_builder/conversations/inv-1');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('data-test-subj', 'investigationFactsChatLink');
    });

    it('is left out without a link', () => {
      renderFacts(captured);

      expect(screen.queryByTestId('investigationFactsChatLink')).not.toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });
  });

  describe('a conversation that recorded nothing', () => {
    it('renders no section at all', () => {
      renderFacts(bare, { showActivity: true });

      const root = screen.getByTestId('investigationFacts');
      expect(root).toBeEmptyDOMElement();
    });
  });

  describe('text from the conversation is only ever text', () => {
    const hostileDetails = (): InvestigationDetails => ({
      ...bare,
      summary: `${HOSTILE_HTML} ${MARKDOWN_LINK}`,
      entities: [{ id: HOSTILE_HTML, name: MARKDOWN_LINK, type: HOSTILE_HTML }],
      activity: {
        eventCount: 2,
        events: [
          {
            id: 'e1',
            kind: 'message',
            time: '2026-11-30T15:29:06.378Z',
            author: HOSTILE_HTML,
            text: MARKDOWN_LINK,
          },
          {
            id: 'e2',
            kind: 'agent_round',
            time: '2026-11-30T15:29:07.378Z',
            text: HOSTILE_HTML,
            tools: [MARKDOWN_LINK, HOSTILE_HTML],
          },
        ],
      },
    });

    it('renders the summary, entities, events, authors and tools literally', () => {
      const { container } = renderFacts(hostileDetails(), { showActivity: true });
      openActivity();

      const text = screen.getByTestId('investigationFacts').textContent ?? '';
      expect(text).toContain(`${HOSTILE_HTML} ${MARKDOWN_LINK}`);
      expect(screen.getByTestId('investigationFactsEntities')).toHaveTextContent(
        `${MARKDOWN_LINK} (${HOSTILE_HTML})`
      );
      expect(screen.getByTestId('investigationFactsEvent-e1')).toHaveTextContent(HOSTILE_HTML);
      expect(screen.getByTestId('investigationFactsEvent-e1')).toHaveTextContent(MARKDOWN_LINK);
      expect(screen.getByTestId('investigationFactsEvent-e2')).toHaveTextContent(
        `Tools: ${MARKDOWN_LINK}, ${HOSTILE_HTML}`
      );
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('script')).toBeNull();
    });

    it("draws no link from the data: the chat link is the only one, and its target is the caller's", () => {
      const { container } = renderFacts(hostileDetails(), {
        showActivity: true,
        chatHref: '/app/agent_builder/conversations/inv-1',
      });
      openActivity();

      expect(container.querySelectorAll('a')).toHaveLength(1);
      expect(screen.getByRole('link')).toHaveAttribute(
        'href',
        '/app/agent_builder/conversations/inv-1'
      );
      expect(container.querySelector('a[href*="evil.example"]')).toBeNull();
    });

    it('does not read markdown emphasis in a recorded line', () => {
      const { container } = renderFacts(captured, { showActivity: true });
      openActivity();

      const message = screen.getByTestId(
        'investigationFactsEvent-e683ab30-ee51-4094-b97f-938428bdc266'
      );
      expect(message).toHaveTextContent('Proposing to close **2 alerts** out of 4 analyzed');
      expect(container.querySelector('em')).toBeNull();
    });

    it('keeps backticks of the stored summary as they are', () => {
      renderFacts(captured);

      expect(screen.getByTestId('investigationFactsSummaryText')).toHaveTextContent(
        'The `gcp processes` alerts matched'
      );
      expect(screen.getByTestId('investigationFactsSummaryText').querySelector('code')).toBeNull();
    });
  });
});
