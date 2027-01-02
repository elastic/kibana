/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { SIGNIFICANT_EVENTS_ALERT_SOURCE } from '@kbn/significant-events-schema';
import type { InvestigationSubject } from '../../../common/subjects/subject';
import { createSubjectAttachmentRenderer } from './subject_attachment_definition';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { SubjectServices } from './subject_services';
import type { SubjectRowData } from './subject_title';
import { SubjectList, SubjectView } from './subject_view';

// The flyout itself is covered by `subject_details_flyout.test.tsx`; here only the row's choice
// between opening it and following its link matters.
jest.mock('./subject_details_flyout', () => ({
  SubjectDetailsFlyout: ({
    alertId,
    detailsHref,
    onClose,
  }: {
    alertId: string;
    detailsHref?: string;
    onClose: () => void;
  }) => (
    <div data-test-subj="subjectFlyoutStub" data-href={detailsHref}>
      {alertId}
      <button type="button" data-test-subj="subjectFlyoutStubClose" onClick={onClose}>
        close
      </button>
    </div>
  ),
}));

const base = {
  id: 'doc-1',
  spaceId: 'default',
  conversationId: 'conv-1',
  createdAt: '2026-07-28T14:00:00.000Z',
};

const renderView = (subject: InvestigationSubject, services: SubjectServices = {}) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <KibanaContextProvider services={services}>
          <SubjectView document={subject} variant="details" />
        </KibanaContextProvider>
      </I18nProvider>
    </EuiProvider>
  );

/** A `share` whose locators resolve to `/located/<id>?<params>`. */
const createShare = () => {
  const navigate = jest.fn().mockResolvedValue(undefined);
  const services = {
    share: {
      url: {
        locators: {
          get: (locatorId: string) => ({
            getUrl: async (params: object) => `/located/${locatorId}?${JSON.stringify(params)}`,
            navigate,
          }),
        },
      },
    },
  } as unknown as SubjectServices;
  return { services, navigate };
};

describe('SubjectView', () => {
  it('renders an alert as one compact row that links to the alert URL', () => {
    renderView({
      ...base,
      subjectType: 'alert',
      subjectId: 'alert-1',
      snapshot: {
        rule_name: 'High latency',
        status: 'active',
        reason: 'p99 above 500 ms',
        url: '/app/observability/alerts/alert-1',
      },
    });

    const row = screen.getByTestId('investigationSubject-alert');
    expect(row.tagName).toBe('A');
    expect(row).toHaveAttribute('href', '/app/observability/alerts/alert-1');
    expect(row).not.toHaveAttribute('target');
    expect(screen.getByTestId('investigationSubjectTitle')).toHaveTextContent('High latency');
    // EuiTextTruncate shows the full title in a tooltip when it is cut, so no native title too.
    expect(screen.getByTestId('investigationSubjectTitle')).not.toHaveAttribute('title');
    expect(screen.getByTestId('investigationSubjectTrigger')).toHaveTextContent('Trigger · Alert');
    // The row names the subject; the reason and status stay in the alert itself.
    expect(row).not.toHaveTextContent('p99 above 500 ms');
    expect(row).not.toHaveTextContent('active');
  });

  it('does not link an alert URL that is not a path or http(s) URL', () => {
    renderView({
      ...base,
      subjectType: 'alert',
      subjectId: 'alert-1',
      snapshot: { rule_name: 'High latency', url: 'data:text/html,hello' },
    });

    const row = screen.getByTestId('investigationSubject-alert');
    expect(row.tagName).toBe('DIV');
    expect(row).not.toHaveAttribute('href');
  });

  it('falls back to the subject id for an alert without a snapshot', () => {
    renderView({ ...base, subjectType: 'alert', subjectId: 'alert-1' });

    expect(screen.getByTestId('investigationSubjectTitle')).toHaveTextContent('alert-1');
  });

  it("links an alert to its details page through the alerts locator, over the alert's own URL", async () => {
    const { services } = createShare();
    renderView(
      {
        ...base,
        subjectType: 'alert',
        subjectId: 'alert-1',
        snapshot: { rule_name: 'Latency', url: '/app/discover#/view/1' },
      },
      services
    );

    await waitFor(() =>
      expect(screen.getByTestId('investigationSubject-alert')).toHaveAttribute(
        'href',
        '/located/ALERTS_LOCATOR?{"alertId":"alert-1"}'
      )
    );
    const row = screen.getByTestId('investigationSubject-alert');
    expect(row).not.toHaveAttribute('target');
  });

  it('links an alerting v2 alert to its episode details page, by rule name', async () => {
    const { services } = createShare();
    renderView(
      {
        ...base,
        subjectType: 'alert',
        subjectId: 'episode-1',
        snapshot: { source: 'universal', rule_name: 'CPU high', rule_id: 'rule-1' },
      },
      services
    );

    await waitFor(() =>
      expect(screen.getByTestId('investigationSubject-alert')).toHaveAttribute(
        'href',
        '/located/ALERTING_V2_EPISODES_LOCATOR?{"episodeId":"episode-1","host":{"app":"observabilityAlerting","pathPrefix":"/alerts"}}'
      )
    );
    expect(screen.getByTestId('investigationSubjectTitle')).toHaveTextContent('CPU high');
  });

  it('renders a significant event and a question by their summary, without a link', () => {
    renderView({
      ...base,
      subjectType: 'significant_event',
      subjectId: 'event-1',
      summary: 'Checkout errors spiked',
    });
    const event = screen.getByTestId('investigationSubject-significant_event');
    expect(event.tagName).toBe('DIV');
    expect(event).toHaveTextContent('Checkout errors spiked');
    expect(event).toHaveTextContent('Trigger · Significant event');

    renderView({ ...base, subjectType: 'manual', subjectId: 'q-1', summary: 'Why is it slow?' });
    const question = screen.getByTestId('investigationSubject-manual');
    expect(question.tagName).toBe('DIV');
    expect(question).toHaveTextContent('Why is it slow?');
    expect(question).toHaveTextContent('Trigger · Question');
    expect(within(question).queryByTestId('investigationSubjectExpand')).not.toBeInTheDocument();
  });

  it('expands a question title in place without opening a flyout', () => {
    const longQuestion =
      'Investigate why shipping GetQuote is failing. Use platform.core.execute and check APM traces.';
    // jsdom has no text layout: make the title report as truncated (scrollWidth > clientWidth).
    jest
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.getAttribute('data-test-subj') === 'investigationSubjectTitle' ? 80 : 0;
      });
    jest
      .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.getAttribute('data-test-subj') === 'investigationSubjectTitle' ? 240 : 0;
      });

    renderView({
      ...base,
      subjectType: 'manual',
      subjectId: 'q-1',
      summary: longQuestion,
    });

    const question = screen.getByTestId('investigationSubject-manual');
    expect(question.tagName).toBe('BUTTON');
    expect(question).toHaveAttribute('aria-expanded', 'false');
    expect(within(question).getByTestId('investigationSubjectExpand')).toBeInTheDocument();

    fireEvent.click(question);

    expect(question).toHaveAttribute('aria-expanded', 'true');
    expect(question.tagName).toBe('BUTTON');
    expect(within(question).getByTestId('investigationSubjectExpand')).toBeInTheDocument();
    expect(screen.getByTestId('investigationSubjectTitle')).toHaveTextContent(longQuestion);
    expect(screen.queryByTestId('subjectFlyoutStub')).not.toBeInTheDocument();

    // Collapse must keep the same button mounted so keyboard focus is not lost.
    fireEvent.click(question);
    expect(question).toHaveAttribute('aria-expanded', 'false');
    expect(question.tagName).toBe('BUTTON');
    expect(within(question).getByTestId('investigationSubjectExpand')).toBeInTheDocument();
    jest.restoreAllMocks();
  });

  it('renders a Slack thread by its question and opens the thread in a new tab', () => {
    renderView({
      ...base,
      subjectType: 'slack_thread',
      subjectId: 'team:T1/channel:C1/thread:1700000000.000100',
      summary: 'Why is checkout slow?',
      slack: {
        channel: 'oncall',
        thread_ts: '1700000000.000100',
        permalink: 'https://example.slack.com/archives/C1/p1700000000000100',
      },
    });

    const row = screen.getByTestId('investigationSubject-slack_thread');
    expect(row.tagName).toBe('A');
    expect(row).toHaveAttribute('href', 'https://example.slack.com/archives/C1/p1700000000000100');
    expect(row).toHaveAttribute('target', '_blank');
    expect(row).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByTestId('investigationSubjectTitle')).toHaveTextContent(
      'Why is checkout slow?'
    );
    expect(screen.getByTestId('investigationSubjectTrigger')).toHaveTextContent('Trigger · Slack');
    expect(within(row).getByTestId('investigationSubjectExternal')).toBeInTheDocument();
  });

  it('shows emoji for a Slack thread summary stored with shortcodes', async () => {
    renderView({
      ...base,
      subjectType: 'slack_thread',
      subjectId: 'team:T1/channel:C1/thread:1',
      summary: ':cloud-analytics-alert-prod: | :large_orange_circle: | Kibana ECH migration failed',
      slack: { channel: 'oncall', thread_ts: '1' },
    });

    const title = screen.getByTestId('investigationSubjectTitle');
    expect(title).not.toHaveTextContent(':large_orange_circle:');
    await waitFor(() => expect(title).toHaveTextContent('| 🟠 | Kibana ECH migration failed'));
    expect(title).not.toHaveTextContent(':cloud-analytics-alert-prod:');
  });

  it('does not link a Slack permalink that is not an HTTPS URL', () => {
    renderView({
      ...base,
      subjectType: 'slack_thread',
      subjectId: 'team:T1/channel:C1/thread:1',
      summary: 'Why?',
      slack: {
        channel: 'oncall',
        thread_ts: '1',
        permalink: 'http://example.slack.com/archives/C1/p1',
      },
    });

    const row = screen.getByTestId('investigationSubject-slack_thread');
    expect(row.tagName).toBe('DIV');
    expect(row).not.toHaveAttribute('href');
    expect(within(row).queryByTestId('investigationSubjectExternal')).not.toBeInTheDocument();
  });

  it('renders a Slack thread without a link when there is no permalink', () => {
    renderView({
      ...base,
      subjectType: 'slack_thread',
      subjectId: 'team:T1/channel:C1/thread:1',
      summary: 'Why?',
      slack: { channel: 'oncall', thread_ts: '1' },
    });

    const row = screen.getByTestId('investigationSubject-slack_thread');
    expect(row.tagName).toBe('DIV');
    expect(within(row).queryByTestId('investigationSubjectExternal')).not.toBeInTheDocument();
  });
});

describe('SubjectView presentation', () => {
  it('is presented as a significant event when its source says so', () => {
    renderView({
      ...base,
      subjectType: 'alert',
      subjectId: 'episode-1',
      snapshot: { source: 'elastic.significant_events', rule_name: 'Checkout errors' },
    });

    expect(screen.getByTestId('investigationSubject-alert')).toHaveTextContent(
      'Trigger · Significant event'
    );
  });

  it('marks an automated trigger and exposes the automation from a more menu', () => {
    renderView({
      ...base,
      subjectType: 'alert',
      subjectId: 'alert-1',
      via: { label: 'Payments alerts' },
    });

    const row = screen.getByTestId('investigationSubject-alert');
    expect(row).toHaveTextContent('Trigger (automated) · Alert');
    expect(row.tagName).toBe('DIV');
    expect(within(row).getByTestId('investigationSubjectMore')).toBeInTheDocument();

    fireEvent.click(within(row).getByTestId('investigationSubjectMore'));
    expect(screen.getByTestId('investigationSubjectViewAutomation')).toHaveTextContent(
      'View automation'
    );
    expect(screen.getByTestId('investigationSubjectViewAutomation')).toHaveTextContent(
      'Payments alerts'
    );
  });
});

describe('SubjectView alert flyout', () => {
  const alert = {
    ...base,
    subjectType: 'alert' as const,
    subjectId: 'alert-1',
    snapshot: { rule_name: 'High latency', url: '/app/observability/alerts/alert-1' },
  };

  it('gives focus back to the row when the flyout closes', async () => {
    renderView(alert, { http: {} as never });

    const row = screen.getByTestId('investigationSubject-alert');
    row.focus();
    fireEvent.click(row);
    fireEvent.click(await screen.findByTestId('subjectFlyoutStubClose'));
    // The browser leaves focus on the page body when a flyout without its own focus trap unmounts.
    (document.activeElement as HTMLElement | null)?.blur();

    await waitFor(() => expect(row).toHaveFocus());
    expect(screen.queryByTestId('subjectFlyoutStub')).not.toBeInTheDocument();
  });

  it('opens the alert in a flyout instead of navigating, and keeps the href', async () => {
    renderView(alert, { http: {} as never });

    const row = screen.getByTestId('investigationSubject-alert');
    expect(row).toHaveAttribute('href', '/app/observability/alerts/alert-1');

    const click = createEvent.click(row, { bubbles: true, cancelable: true });
    fireEvent(row, click);

    expect(click.defaultPrevented).toBe(true);
    const flyout = await screen.findByTestId('subjectFlyoutStub');
    expect(flyout).toHaveTextContent('alert-1');
    expect(flyout).toHaveAttribute('data-href', '/app/observability/alerts/alert-1');
  });

  it('opens the flyout from a button when the alert has no link', async () => {
    renderView({ ...alert, snapshot: { rule_name: 'High latency' } }, { http: {} as never });

    const row = screen.getByTestId('investigationSubject-alert');
    expect(row.tagName).toBe('BUTTON');
    fireEvent.click(row);

    expect(await screen.findByTestId('subjectFlyoutStub')).toHaveTextContent('alert-1');
  });

  it('lets the browser handle a new-tab click', async () => {
    renderView(alert, { http: {} as never });

    const row = screen.getByTestId('investigationSubject-alert');
    const click = createEvent.click(row, { bubbles: true, cancelable: true, metaKey: true });
    fireEvent(row, click);

    expect(click.defaultPrevented).toBe(false);
    expect(screen.queryByTestId('subjectFlyoutStub')).not.toBeInTheDocument();
  });

  it('navigates as before when the flyout has no services', async () => {
    const { services, navigate } = createShare();
    renderView(alert, services);

    await waitFor(() =>
      expect(screen.getByTestId('investigationSubject-alert')).toHaveAttribute(
        'href',
        '/located/ALERTS_LOCATOR?{"alertId":"alert-1"}'
      )
    );
    fireEvent.click(screen.getByTestId('investigationSubject-alert'));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ alertId: 'alert-1' }));
    expect(screen.queryByTestId('subjectFlyoutStub')).not.toBeInTheDocument();
  });
});

describe('SubjectView significant event with a registered flyout', () => {
  const event = {
    ...base,
    subjectType: 'alert' as const,
    subjectId: 'event-1',
    summary: 'Checkout errors spiked',
    snapshot: { source: SIGNIFICANT_EVENTS_ALERT_SOURCE },
  };

  it('opens the flyout on click although the event has no link', async () => {
    const getAlertFlyout = (source?: string) =>
      source === SIGNIFICANT_EVENTS_ALERT_SOURCE ? () => null : undefined;
    renderView(event, { getAlertFlyout });

    const row = screen.getByTestId('investigationSubject-alert');
    expect(row.tagName).toBe('BUTTON');
    fireEvent.click(row);

    expect(await screen.findByTestId('subjectFlyoutStub')).toHaveTextContent('event-1');
  });
});

describe('SubjectView alert with a registered flyout', () => {
  const sourceAlert = {
    ...base,
    subjectType: 'alert' as const,
    subjectId: 'episode-1',
    snapshot: { source: 'elastic.example', rule_name: 'Checkout errors' },
  };

  it('opens the registered flyout in place instead of navigating', async () => {
    const { services, navigate } = createShare();
    const getAlertFlyout = jest.fn((source?: string) =>
      source === 'elastic.example' ? () => null : undefined
    );
    renderView(sourceAlert, { ...services, getAlertFlyout });

    await waitFor(() =>
      expect(screen.getByTestId('investigationSubject-alert')).toHaveAttribute('href')
    );
    const row = screen.getByTestId('investigationSubject-alert');
    const click = createEvent.click(row, { bubbles: true, cancelable: true });
    fireEvent(row, click);

    expect(click.defaultPrevented).toBe(true);
    expect(await screen.findByTestId('subjectFlyoutStub')).toHaveTextContent('episode-1');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('opens a flyout registered after the row rendered, since it decides when clicked', async () => {
    const { services, navigate } = createShare();
    const registry: { flyout?: () => null } = {};
    renderView(sourceAlert, { ...services, getAlertFlyout: () => registry.flyout });
    await waitFor(() =>
      expect(screen.getByTestId('investigationSubject-alert')).toHaveAttribute('href')
    );

    registry.flyout = () => null;
    const row = screen.getByTestId('investigationSubject-alert');
    const click = createEvent.click(row, { bubbles: true, cancelable: true });
    fireEvent(row, click);

    expect(click.defaultPrevented).toBe(true);
    expect(await screen.findByTestId('subjectFlyoutStub')).toHaveTextContent('episode-1');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('lets the browser handle a new-tab click', async () => {
    const { services, navigate } = createShare();
    renderView(sourceAlert, { ...services, getAlertFlyout: () => () => null });

    await waitFor(() =>
      expect(screen.getByTestId('investigationSubject-alert')).toHaveAttribute('href')
    );
    const row = screen.getByTestId('investigationSubject-alert');
    const click = createEvent.click(row, { bubbles: true, cancelable: true, metaKey: true });
    fireEvent(row, click);

    expect(click.defaultPrevented).toBe(false);
    expect(screen.queryByTestId('subjectFlyoutStub')).not.toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
  });
});

const alertStart = (id: string): string => `2026-07-28T14:0${id.slice(-1)}:00.000Z`;

const alertSubject = (id: string): SubjectRowData => ({
  type: 'alert',
  id,
  snapshot: {
    rule_name: `Rule ${id}`,
    url: `/app/observability/alerts/${id}`,
    start: alertStart(id),
  },
});

const renderList = (subjects: SubjectRowData[], services: SubjectServices = {}) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <KibanaContextProvider services={services}>
          <SubjectList subjects={subjects} />
        </KibanaContextProvider>
      </I18nProvider>
    </EuiProvider>
  );

describe('SubjectList', () => {
  describe('with what the subjects came through', () => {
    const locator = { id: 'SOME_LOCATOR', params: { automationId: 'automation-1' } };
    const via = { label: 'Payments alerts', locator };
    const withVia = (subject: SubjectRowData): SubjectRowData => ({ ...subject, via });
    const locatedHref = `/located/SOME_LOCATOR?${JSON.stringify(locator.params)}`;

    it('marks the trigger automated and links to the automation from the more menu', async () => {
      const { services, navigate } = createShare();
      renderList([withVia(alertSubject('a-1'))], services);

      const row = screen.getByTestId('investigationSubject-alert');
      expect(row).toHaveTextContent(/^Rule a-1Trigger \(automated\) · Alert$/);
      expect(row.tagName).toBe('DIV');
      expect(within(row).getByTestId('investigationSubjectMore')).toBeInTheDocument();

      fireEvent.click(within(row).getByTestId('investigationSubjectMore'));
      expect(await screen.findByTestId('investigationSubjectViewAutomation')).toHaveTextContent(
        'Payments alerts'
      );
      await waitFor(() =>
        expect(screen.getByTestId('investigationSubjectViewAutomation')).toHaveAttribute(
          'href',
          locatedHref
        )
      );

      fireEvent.click(screen.getByTestId('investigationSubjectViewAutomation'));
      expect(navigate).toHaveBeenCalledWith(locator.params);
    });

    it('opens the flyout registered for the locator instead of navigating', async () => {
      const { services, navigate } = createShare();
      const ViaFlyout = ({ params, onClose }: { params: object; onClose: () => void }) => (
        <button type="button" data-test-subj="viaFlyoutStub" onClick={onClose}>
          {JSON.stringify(params)}
        </button>
      );
      renderList([withVia(alertSubject('a-1'))], {
        ...services,
        getViaFlyout: (locatorId) => (locatorId === locator.id ? ViaFlyout : undefined),
      });

      fireEvent.click(screen.getByTestId('investigationSubjectMore'));
      await waitFor(() =>
        expect(screen.getByTestId('investigationSubjectViewAutomation')).toHaveAttribute('href')
      );
      fireEvent.click(screen.getByTestId('investigationSubjectViewAutomation'));

      expect(screen.getByTestId('viaFlyoutStub')).toHaveTextContent(JSON.stringify(locator.params));
      expect(navigate).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId('viaFlyoutStub'));
      expect(screen.queryByTestId('viaFlyoutStub')).not.toBeInTheDocument();
    });

    it('leaves a Ctrl-click on "View automation" to the browser instead of opening the flyout', async () => {
      const { services } = createShare();
      const ViaFlyout = () => <div data-test-subj="viaFlyoutStub" />;
      renderList([withVia(alertSubject('a-1'))], {
        ...services,
        getViaFlyout: () => ViaFlyout,
      });

      fireEvent.click(screen.getByTestId('investigationSubjectMore'));
      await waitFor(() =>
        expect(screen.getByTestId('investigationSubjectViewAutomation')).toHaveAttribute('href')
      );
      fireEvent.click(screen.getByTestId('investigationSubjectViewAutomation'), { ctrlKey: true });

      expect(screen.queryByTestId('viaFlyoutStub')).not.toBeInTheDocument();
    });

    it('puts one more menu on the "N alerts" row when every alert shares the automation', () => {
      const { services } = createShare();
      renderList([alertSubject('a-1'), alertSubject('a-2')].map(withVia), services);

      expect(screen.getByTestId('investigationSubject-alerts')).toHaveTextContent(
        'Trigger (automated) · Alert'
      );
      expect(screen.getAllByTestId('investigationSubjectMore')).toHaveLength(1);
    });

    it('leaves the "N alerts" row without a more menu when the alerts did not all come through the same thing', async () => {
      const { services } = createShare();
      renderList(
        [
          withVia(alertSubject('a-1')),
          { ...alertSubject('a-2'), via: { label: 'Checkout alerts' } },
          alertSubject('a-3'),
        ],
        services
      );

      await waitFor(() =>
        expect(screen.getByTestId('investigationSubject-alerts')).toHaveAttribute('href')
      );
      expect(screen.queryByTestId('investigationSubjectMore')).not.toBeInTheDocument();
      expect(screen.getByTestId('investigationSubject-alerts')).toHaveTextContent(
        'Trigger · Alert'
      );
    });

    it('shows a more menu on each listed alert instead when the alerts did not all come through the same thing', () => {
      renderList([
        withVia(alertSubject('a-1')),
        { ...alertSubject('a-2'), via: { label: 'Checkout alerts' } },
        alertSubject('a-3'),
      ]);

      expect(screen.queryByTestId('investigationSubjectMore')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('investigationSubject-alerts'));

      expect(screen.getAllByTestId('investigationSubjectMore')).toHaveLength(2);
      fireEvent.click(screen.getAllByTestId('investigationSubjectMore')[0]);
      expect(screen.getByTestId('investigationSubjectViewAutomation')).toHaveTextContent(
        'Payments alerts'
      );
    });

    it('disables View automation when the locator is not registered', () => {
      const services = {
        share: { url: { locators: { get: () => undefined } } },
      } as unknown as SubjectServices;
      renderList([withVia(alertSubject('a-1'))], services);

      fireEvent.click(screen.getByTestId('investigationSubjectMore'));
      expect(screen.getByTestId('investigationSubjectViewAutomation')).toBeDisabled();
      expect(screen.getByTestId('investigationSubjectViewAutomation')).toHaveTextContent(
        'Payments alerts'
      );
    });

    it('still names the automation when the subject records no locator', () => {
      const { services } = createShare();
      renderList([{ ...alertSubject('a-1'), via: { label: 'Slack bot' } }], services);

      fireEvent.click(screen.getByTestId('investigationSubjectMore'));
      expect(screen.getByTestId('investigationSubjectViewAutomation')).toHaveTextContent(
        'Slack bot'
      );
      expect(screen.getByTestId('investigationSubjectViewAutomation')).toBeDisabled();
    });

    it('shows no more menu for a subject without an automation', () => {
      renderList([alertSubject('a-1')], createShare().services);

      expect(screen.queryByTestId('investigationSubjectMore')).not.toBeInTheDocument();
      expect(screen.getByTestId('investigationSubject-alert')).toHaveTextContent('Trigger · Alert');
    });
  });

  it('renders one row per subject when there is at most one alert', () => {
    renderList([alertSubject('a-1'), { type: 'manual', id: 'q-1', summary: 'Why is it slow?' }]);

    // A single alert keeps the plain trigger line; only nested alerts show their start.
    expect(screen.getByTestId('investigationSubject-alert')).toHaveTextContent(
      /^Rule a-1Trigger · Alert$/
    );
    expect(screen.getByTestId('investigationSubject-manual')).toHaveTextContent('Why is it slow?');
    expect(screen.queryByTestId('investigationSubject-alerts')).not.toBeInTheDocument();
  });

  it('hides a Slack thread that no trigger started and keeps one that did', () => {
    renderList([
      { type: 'manual', id: 'q-1', summary: 'Why is it slow?' },
      { type: 'slack_thread', id: 'notification', slack: { channel: 'C1', thread_ts: '1.1' } },
      {
        type: 'slack_thread',
        id: 'trigger',
        trigger_type: 'automatic',
        slack: { channel: 'C2', thread_ts: '2.2' },
      },
    ]);

    const rows = screen.getAllByTestId('investigationSubject-slack_thread');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('#C2');
  });

  it('lists several alerts inline when there is no alerts list to link to', () => {
    renderList([
      alertSubject('a-1'),
      { type: 'manual', id: 'q-1', summary: 'Why is it slow?' },
      alertSubject('a-2'),
      alertSubject('a-3'),
    ]);

    const summary = screen.getByTestId('investigationSubject-alerts');
    expect(summary.tagName).toBe('BUTTON');
    expect(summary).toHaveAttribute('aria-expanded', 'false');
    expect(summary).toHaveTextContent('3 alerts');
    expect(summary).toHaveTextContent('Trigger · Alert');
    expect(screen.queryByTestId('investigationSubject-alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('investigationSubject-manual')).toBeInTheDocument();

    fireEvent.click(summary);

    expect(summary).toHaveAttribute('aria-expanded', 'true');
    expect(
      screen.getAllByTestId('investigationSubject-alert').map((row) => row.getAttribute('href'))
    ).toEqual([
      '/app/observability/alerts/a-1',
      '/app/observability/alerts/a-2',
      '/app/observability/alerts/a-3',
    ]);
    // Alerts of one rule share a name, so each nested row also says when that alert started.
    // Match FormattedTime (Intl), not moment — importing the common package can change moment's default zone.
    const formatAlertStart = (iso: string): string =>
      new Intl.DateTimeFormat('en', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      }).format(new Date(iso));
    expect(
      screen
        .getAllByTestId('investigationSubject-alert')
        .map((row) => within(row).getByTestId('investigationSubjectTrigger').textContent)
    ).toEqual(
      ['a-1', 'a-2', 'a-3'].map((id) => `Trigger · Alert · ${formatAlertStart(alertStart(id))}`)
    );

    fireEvent.click(summary);

    expect(screen.queryByTestId('investigationSubject-alert')).not.toBeInTheDocument();
  });

  it('links several alerts to the alerts list, filtered to them', async () => {
    const { services, navigate } = createShare();
    renderList([alertSubject('a-1'), alertSubject('a-2'), alertSubject('a-3')], services);

    // The row starts as a plain toggle and becomes the link once the locator resolves.
    await waitFor(() =>
      expect(screen.getByTestId('investigationSubject-alerts')).toHaveAttribute('href')
    );
    const summary = screen.getByTestId('investigationSubject-alerts');

    expect(summary.tagName).toBe('A');
    expect(summary).toHaveTextContent('3 alerts');
    expect(JSON.parse(summary.getAttribute('href')!.split('?')[1])).toEqual({
      host: { app: 'observabilityAlerting', pathPrefix: '/alerts' },
      filters: {
        queryString:
          'alert.id: ("a-1" or "a-2" or "a-3") or kibana.alert.uuid: ("a-1" or "a-2" or "a-3")',
        status: 'all',
      },
      // A minute before the earliest alert start.
      timeRange: { from: '2026-07-28T14:00:00.000Z', to: 'now' },
    });
    // The alerts are on that page, not under the row.
    expect(screen.queryByTestId('investigationSubject-alert')).not.toBeInTheDocument();

    expect(summary).toHaveAttribute('target', '_blank');
    expect(summary).toHaveAttribute('rel', 'noopener noreferrer');
    const click = createEvent.click(summary, { bubbles: true, cancelable: true });
    fireEvent(summary, click);

    expect(click.defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('createSubjectAttachmentRenderer', () => {
  it('labels subjects by type', () => {
    const { getLabel } = createSubjectAttachmentRenderer({});

    expect(
      getLabel({
        ...base,
        subjectType: 'alert',
        subjectId: 'a',
        snapshot: { rule_name: 'High latency' },
      })
    ).toBe('Alert: High latency');
    expect(
      getLabel({
        ...base,
        subjectType: 'slack_thread',
        subjectId: 't',
        slack: { channel: 'oncall', thread_ts: '1' },
      })
    ).toBe('Slack: #oncall');
    expect(getLabel({ ...base, subjectType: 'manual', subjectId: 'q' })).toBe('Question');
  });

  it("links the loaded content through the plugin's locators", async () => {
    const SubjectContent = await createSubjectAttachmentRenderer(
      createShare().services
    ).loadContent();

    render(
      <EuiProvider>
        <I18nProvider>
          <SubjectContent
            document={{ ...base, subjectType: 'alert', subjectId: 'alert-1' }}
            variant="inline"
          />
        </I18nProvider>
      </EuiProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId('investigationSubject-alert')).toHaveAttribute(
        'href',
        '/located/ALERTS_LOCATOR?{"alertId":"alert-1"}'
      )
    );
  });
});
