/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Make sure expect().toHaveStyleRule is using emotion's matchers
import { matchers as emotionMatchers } from '@emotion/jest';

expect.extend(emotionMatchers);

import React from 'react';
import { fireEvent, screen, within } from '@testing-library/react';
import { TRAIL_EVIDENCE_FIELDS } from '@kbn/alertzero-common';
import type { TrailNode } from '@kbn/alertzero-common';
import { evidenceNode } from '../graph/__fixtures__/trail_fixtures';
import { renderWithProviders } from '../graph/__fixtures__/render_with_providers';
import { EvidenceFacts } from './evidence_facts';
import { EVIDENCE_FIELD_LABELS } from './evidence_translations';

type EvidenceDetails = Extract<TrailNode, { type: 'evidence' }>['details'];

const HOSTILE_HTML = '<img src=x onerror=alert(1)>';
const MARKDOWN_LINK = '[click me](https://evil.example/phish)';

const renderFacts = (
  details: EvidenceDetails,
  alertIds?: string[],
  getAlertHref?: (alertId: string) => string | undefined
) =>
  renderWithProviders(
    <EvidenceFacts details={details} alertIds={alertIds} getAlertHref={getAlertHref} />
  );

const LONG_ID = 'b444831f1cd309366aa547c23e2dc3ce0cd795481a9cba7105495246b4eea9f0';
const withAlertId = (alertId: string): EvidenceDetails => ({
  alerts: [{ alertId, fields: [{ key: 'event_action', value: 'exec' }] }],
  alertCount: 1,
});

const emptyDetails = (overrides: Partial<EvidenceDetails> = {}): EvidenceDetails => ({
  alerts: [],
  alertCount: 0,
  ...overrides,
});

describe('EvidenceFacts', () => {
  describe('the rows of labels and values', () => {
    it('line a label up with its value: no margin or title style on a label, even after a value', () => {
      const { container } = renderFacts(evidenceNode().details);

      const list = container.querySelector('dl');
      expect(list).not.toBeNull();
      expect(list).toHaveStyleRule('align-items', 'baseline');
      // `dd + dt` is the selector the text styles of EUI give a top margin.
      const labels = { target: /dd ?\+ ?dt/ };
      expect(list).toHaveStyleRule('margin', '0', labels);
      expect(list).toHaveStyleRule('padding', '0', labels);
      expect(list).toHaveStyleRule('line-height', 'inherit', labels);
    });

    it('lines the labels of the alert fields up the same way, and wraps long values', () => {
      const { container } = renderFacts(evidenceNode().details);

      const lists = container.querySelectorAll('dl');
      expect(lists.length).toBeGreaterThan(1);
      lists.forEach((list) => expect(list).toHaveStyleRule('align-items', 'baseline'));
      lists.forEach((list) =>
        expect(list).toHaveStyleRule('overflow-wrap', 'anywhere', { target: 'dd' })
      );
    });
  });

  describe('the run-level facts', () => {
    it('shows the rule name, severity and type', () => {
      renderFacts(evidenceNode().details);

      expect(screen.getByTestId('evidenceFactsRuleName')).toHaveTextContent('gcp processes');
      expect(screen.getByTestId('evidenceFactsRuleSeverity')).toHaveTextContent('High');
      expect(screen.getByTestId('evidenceFactsRuleType')).toHaveTextContent('query');
    });

    it('shows a severity this UI does not know as it is', () => {
      renderFacts(emptyDetails({ rule: { severity: 'catastrophic' } }));

      expect(screen.getByTestId('evidenceFactsRuleSeverity')).toHaveTextContent('catastrophic');
    });

    it('shows the prevalence as alerts, sources and actors', () => {
      renderFacts(evidenceNode().details);

      expect(screen.getByTestId('evidenceFactsPrevalence')).toHaveTextContent(
        '4 alerts, 1 source, 1 actor'
      );
    });

    it('uses the plural forms', () => {
      renderFacts(
        emptyDetails({
          prevalence: { totalAlerts: 1, uniqueSources: 2, uniqueActors: 3, topSources: [] },
        })
      );

      expect(screen.getByTestId('evidenceFactsPrevalence')).toHaveTextContent(
        '1 alert, 2 sources, 3 actors'
      );
    });

    it('lists the top sources with their alert counts', () => {
      renderFacts(evidenceNode().details);

      expect(screen.getByTestId('evidenceFactsTopSources')).toHaveTextContent(
        'gke-prod-cluster-billing-api-7f3a (4 alerts)'
      );
    });

    it('shows the noise counts', () => {
      renderFacts(emptyDetails({ noise: { totalAlerts: 12, uniqueSources: 3, uniqueActors: 1 } }));

      expect(screen.getByTestId('evidenceFactsNoise')).toHaveTextContent(
        '12 alerts, 3 sources, 1 actor'
      );
    });

    it('shows the close history and its reasons', () => {
      renderFacts(
        emptyDetails({
          closeHistory: { totalClosed: 5, falsePositives: 2, reasons: ['Known scanner', 'Test'] },
        })
      );

      expect(screen.getByTestId('evidenceFactsCloseHistory')).toHaveTextContent(
        '5 closed alerts, 2 false positives'
      );
      expect(screen.getByTestId('evidenceFactsCloseReasons')).toHaveTextContent('Known scanner');
      expect(screen.getByTestId('evidenceFactsCloseReasons')).toHaveTextContent('Test');
    });

    it('shows a real zero of the close history, which is a recorded fact', () => {
      renderFacts(evidenceNode().details);

      expect(screen.getByTestId('evidenceFactsCloseHistory')).toHaveTextContent(
        '0 closed alerts, 0 false positives'
      );
    });
  });

  describe('the alert ids', () => {
    const hrefOf = (alertId: string): string => `/app/security/alerts?id=${alertId}`;

    it('is a link to the alert, opened in a new tab and named by the full id, when the caller gives an href', () => {
      renderFacts(withAlertId(LONG_ID), undefined, hrefOf);

      const link = screen.getByTestId(`evidenceFactsAlertId-${LONG_ID}`);
      expect(link.tagName).toBe('A');
      expect(link).toHaveAttribute('href', hrefOf(LONG_ID));
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('aria-label', `Open alert ${LONG_ID}`);
      expect(screen.getByRole('link', { name: `Open alert ${LONG_ID}` })).toBe(link);
    });

    it.each<[string, ((alertId: string) => string | undefined) | undefined]>([
      ['no way to build one', undefined],
      ['an href of none', () => undefined],
    ])('is plain text, still whole in the document, with %s', (_name, getAlertHref) => {
      const { container } = renderFacts(withAlertId(LONG_ID), undefined, getAlertHref);

      const id = screen.getByTestId(`evidenceFactsAlertId-${LONG_ID}`);
      expect(id.tagName).not.toBe('A');
      expect(id).toHaveTextContent(LONG_ID);
      expect(container.querySelector('a')).toBeNull();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('asks for the href by the id of each alert, from the shown alerts only', () => {
      const getAlertHref = jest.fn(hrefOf);

      renderFacts(evidenceNode().details, ['a2'], getAlertHref);

      expect(getAlertHref).toHaveBeenCalledWith('a2');
      expect(getAlertHref).not.toHaveBeenCalledWith('a1');
    });

    it('is cut to one line with an ellipsis by style only: the whole id is in the text and the tooltip', () => {
      renderFacts(withAlertId(LONG_ID), undefined, hrefOf);

      const id = screen.getByTestId(`evidenceFactsAlertId-${LONG_ID}`);
      expect(id).toHaveTextContent(LONG_ID);
      expect(id.textContent).toHaveLength(64);
      expect(id).toHaveAttribute('title', LONG_ID);
      expect(id).toHaveStyleRule('text-overflow', 'ellipsis');
      expect(id).toHaveStyleRule('white-space', 'nowrap');
      expect(id).toHaveStyleRule('overflow', 'hidden');
      expect(id).toHaveStyleRule('min-width', '0');
    });

    it('is cut the same way when it is plain text', () => {
      renderFacts(withAlertId(LONG_ID));

      const id = screen.getByTestId(`evidenceFactsAlertId-${LONG_ID}`);
      expect(id).toHaveAttribute('title', LONG_ID);
      expect(id).toHaveStyleRule('text-overflow', 'ellipsis');
      expect(id).toHaveStyleRule('white-space', 'nowrap');
      expect(id).toHaveStyleRule('overflow', 'hidden');
    });

    describe('the copy button', () => {
      let copied: string[];
      const execCommand = document.execCommand;
      beforeEach(() => {
        copied = [];
        document.execCommand = jest.fn(() => {
          copied.push(window.getSelection()?.toString() ?? '');
          return true;
        });
      });
      afterEach(() => {
        document.execCommand = execCommand;
      });

      it('is a button of its own, outside the link, named Copy alert ID', () => {
        renderFacts(withAlertId(LONG_ID), undefined, hrefOf);

        const button = screen.getByTestId(`evidenceFactsAlertCopy-${LONG_ID}`);
        expect(button.tagName).toBe('BUTTON');
        expect(button).toHaveAttribute('aria-label', 'Copy alert ID');
        expect(screen.getByRole('button', { name: 'Copy alert ID' })).toBe(button);
        expect(screen.getByTestId(`evidenceFactsAlertId-${LONG_ID}`)).not.toContainElement(button);
        expect(button.closest('a')).toBeNull();
        // Nothing interactive is nested in the link either.
        expect(
          screen
            .getByTestId(`evidenceFactsAlertId-${LONG_ID}`)
            .querySelector('button, a, [role="button"]')
        ).toBeNull();
      });

      it('has one for each alert shown', () => {
        renderFacts(evidenceNode().details, undefined, hrefOf);

        expect(screen.getAllByRole('button', { name: 'Copy alert ID' })).toHaveLength(2);
      });

      it('copies the full id, not the shortened one', () => {
        renderFacts(withAlertId(LONG_ID), undefined, hrefOf);

        fireEvent.click(screen.getByTestId(`evidenceFactsAlertCopy-${LONG_ID}`));

        expect(copied).toEqual([LONG_ID]);
      });

      it('copies the id when the alert has no link', () => {
        renderFacts(withAlertId(LONG_ID));

        fireEvent.click(screen.getByTestId(`evidenceFactsAlertCopy-${LONG_ID}`));

        expect(copied).toEqual([LONG_ID]);
      });

      it('does not follow the link', () => {
        renderFacts(withAlertId(LONG_ID), undefined, hrefOf);
        const link = screen.getByTestId(`evidenceFactsAlertId-${LONG_ID}`);
        const onLinkClick = jest.fn();
        link.addEventListener('click', onLinkClick);

        fireEvent.click(screen.getByTestId(`evidenceFactsAlertCopy-${LONG_ID}`));

        expect(onLinkClick).not.toHaveBeenCalled();
      });

      it('follows the link in the tab order: the link, then the copy button', () => {
        renderFacts(withAlertId(LONG_ID), undefined, hrefOf);

        const link = screen.getByTestId(`evidenceFactsAlertId-${LONG_ID}`);
        const button = screen.getByTestId(`evidenceFactsAlertCopy-${LONG_ID}`);
        expect(link.compareDocumentPosition(button)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        expect(link).not.toHaveAttribute('tabindex', '-1');
        expect(button).not.toHaveAttribute('tabindex', '-1');
      });
    });

    it('is only ever text: a hostile id stays literal, and the href is not built from it', () => {
      const hostile = '<img src=x onerror=alert(1)>';
      const getAlertHref = jest.fn(() => '/app/security/alerts?built=elsewhere');
      const { container } = renderFacts(withAlertId(hostile), undefined, getAlertHref);

      const id = screen.getByTestId(`evidenceFactsAlertId-${hostile}`);
      expect(id).toHaveTextContent(hostile);
      expect(container.querySelector('img')).toBeNull();
      expect(id).toHaveAttribute('href', '/app/security/alerts?built=elsewhere');
    });
  });

  describe('the entities', () => {
    it('lists each entity by its name with its type, else by its id', () => {
      renderFacts(
        emptyDetails({
          entities: [
            { id: 'host:web-1', name: 'web-1', type: 'host' },
            { id: 'user:alice@corp', type: 'user' },
            { id: 'service:billing' },
          ],
        })
      );

      const row = screen.getByTestId('evidenceFactsEntities');
      expect(screen.getByText('Entities')).toBeInTheDocument();
      expect(
        within(row)
          .getAllByRole('listitem')
          .map(({ textContent }) => textContent)
      ).toEqual(['web-1 (host)', 'user:alice@corp (user)', 'service:billing']);
    });

    it('shows the entity row together with the other run-level facts', () => {
      renderFacts({
        ...evidenceNode().details,
        entities: [{ id: 'host:web-1', name: 'web-1', type: 'host' }],
      });

      expect(screen.getByTestId('evidenceFactsRuleName')).toBeInTheDocument();
      expect(screen.getByTestId('evidenceFactsEntities')).toHaveTextContent('web-1 (host)');
    });

    it.each<[string, EvidenceDetails['entities']]>([
      ['absent', undefined],
      ['empty', []],
      ['not a list', 'nope' as never],
      ['made of items with no id or name', [{ id: '' }, { id: '', name: '' }, null as never]],
    ])('shows no row when the entities are %s', (_name, entities) => {
      renderFacts(emptyDetails({ rule: { name: 'a rule' }, entities }));

      expect(screen.getByTestId('evidenceFactsRuleName')).toBeInTheDocument();
      expect(screen.queryByTestId('evidenceFactsEntities')).not.toBeInTheDocument();
      expect(screen.queryByText('Entities')).not.toBeInTheDocument();
    });

    it('skips an entity with nothing to show and keeps the others', () => {
      renderFacts(
        emptyDetails({
          entities: [
            { id: '', name: '', type: 'host' },
            { id: 'host:web-2', type: '' },
          ],
        })
      );

      expect(
        within(screen.getByTestId('evidenceFactsEntities'))
          .getAllByRole('listitem')
          .map(({ textContent }) => textContent)
      ).toEqual(['host:web-2']);
    });
  });

  describe('a missing piece', () => {
    it('renders nothing for any run-level piece the node does not have', () => {
      renderFacts(emptyDetails());

      [
        'evidenceFactsRuleName',
        'evidenceFactsRuleSeverity',
        'evidenceFactsRuleType',
        'evidenceFactsPrevalence',
        'evidenceFactsTopSources',
        'evidenceFactsNoise',
        'evidenceFactsCloseHistory',
        'evidenceFactsCloseReasons',
        'evidenceFactsEntities',
        'evidenceFactsAlerts',
      ].forEach((testSubj) => expect(screen.queryByTestId(testSubj)).not.toBeInTheDocument());
      expect(screen.getByTestId('evidenceFacts').textContent).toBe('');
    });

    it('renders no row for a rule piece that is absent when other pieces are there', () => {
      renderFacts(
        emptyDetails({
          rule: { severity: 'low' },
          noise: { totalAlerts: 2, uniqueSources: 1, uniqueActors: 1 },
        })
      );

      expect(screen.getByTestId('evidenceFactsRuleSeverity')).toBeInTheDocument();
      expect(screen.getByTestId('evidenceFactsNoise')).toBeInTheDocument();
      expect(screen.queryByTestId('evidenceFactsRuleName')).not.toBeInTheDocument();
      expect(screen.queryByTestId('evidenceFactsRuleType')).not.toBeInTheDocument();
      expect(screen.queryByTestId('evidenceFactsPrevalence')).not.toBeInTheDocument();
      expect(screen.queryByTestId('evidenceFactsCloseHistory')).not.toBeInTheDocument();
      expect(screen.getByTestId('evidenceFacts').textContent).not.toMatch(/undefined|null|NaN/);
    });

    it('renders no 0 and no "none" for a piece that is absent', () => {
      renderFacts(
        emptyDetails({
          rule: { name: 'only a name' },
          alerts: [{ alertId: 'a1', fields: [] }],
          alertCount: 1,
        })
      );

      const text = screen.getByTestId('evidenceFacts').textContent ?? '';
      expect(text).toContain('only a name');
      expect(text).not.toMatch(/0/);
      expect(text).not.toMatch(/none/i);
      expect(text).not.toMatch(/undefined|NaN|null/);
    });

    it('renders no sources, reasons or related alerts when they are empty or absent', () => {
      renderFacts(
        emptyDetails({
          prevalence: { totalAlerts: 2, uniqueSources: 1, uniqueActors: 1, topSources: [] },
          closeHistory: { totalClosed: 1, falsePositives: 1, reasons: [] },
          alerts: [{ alertId: 'a1', fields: [{ key: 'event_action', value: 'exec' }] }],
          alertCount: 1,
        })
      );

      expect(screen.getByTestId('evidenceFactsPrevalence')).toBeInTheDocument();
      expect(screen.queryByTestId('evidenceFactsTopSources')).not.toBeInTheDocument();
      expect(screen.queryByTestId('evidenceFactsCloseReasons')).not.toBeInTheDocument();
      expect(screen.queryByTestId('evidenceFactsRelated-a1')).not.toBeInTheDocument();
      expect(screen.queryByTestId('evidenceFactsRelatedSummary-a1')).not.toBeInTheDocument();
    });

    it('leaves out a count that is not a number', () => {
      renderFacts(
        emptyDetails({
          prevalence: {
            totalAlerts: Number.NaN,
            uniqueSources: 1,
            uniqueActors: 1,
            topSources: [],
          },
          alerts: [{ alertId: 'a1', fields: [], relatedCount: Number.NaN }],
          alertCount: 1,
        })
      );

      expect(screen.queryByTestId('evidenceFactsPrevalence')).not.toBeInTheDocument();
      expect(screen.queryByTestId('evidenceFactsRelated-a1')).not.toBeInTheDocument();
    });

    it('survives a node whose lists are not lists', () => {
      const malformed = {
        alerts: 'nope',
        alertCount: 1,
        prevalence: { totalAlerts: 1, uniqueSources: 1, uniqueActors: 1, topSources: 'nope' },
        closeHistory: { totalClosed: 1, falsePositives: 0, reasons: 'nope' },
      } as never;

      renderFacts(malformed);

      expect(screen.getByTestId('evidenceFactsPrevalence')).toBeInTheDocument();
      expect(screen.queryByTestId('evidenceFactsAlerts')).not.toBeInTheDocument();
    });
  });

  describe('the alerts', () => {
    it('shows each alert with its curated fields under translated labels, and its related count', () => {
      renderFacts(evidenceNode().details);

      const first = screen.getByTestId('evidenceFactsAlert-a1');
      expect(first).toHaveTextContent('a1');
      expect(within(first).getByText('Event action')).toBeInTheDocument();
      expect(within(first).getByText('exec')).toBeInTheDocument();
      expect(within(first).getByText('Command line')).toBeInTheDocument();
      expect(within(first).getByText('/bin/sh -c probe')).toBeInTheDocument();
      expect(screen.getByTestId('evidenceFactsRelated-a1')).toHaveTextContent('Related alerts: 3');
      expect(screen.getByTestId('evidenceFactsAlert-a2')).toHaveTextContent('Host name');
    });

    it('shows the related summary of an alert', () => {
      renderFacts(
        emptyDetails({
          alerts: [
            { alertId: 'a1', fields: [], relatedCount: 3, relatedSummary: 'Three exec events' },
          ],
          alertCount: 1,
        })
      );

      expect(screen.getByTestId('evidenceFactsRelatedSummary-a1')).toHaveTextContent(
        'Three exec events'
      );
    });

    it('has a translated label for every curated field', () => {
      TRAIL_EVIDENCE_FIELDS.forEach(({ key }) => {
        expect(EVIDENCE_FIELD_LABELS).toHaveProperty(key);
        expect(EVIDENCE_FIELD_LABELS[key as keyof typeof EVIDENCE_FIELD_LABELS]).not.toBe(key);
      });
    });

    it('labels every curated field, not its raw key', () => {
      renderFacts(
        emptyDetails({
          alerts: [
            {
              alertId: 'a1',
              fields: TRAIL_EVIDENCE_FIELDS.map(({ key }) => ({ key, value: `value of ${key}` })),
            },
          ],
          alertCount: 1,
        })
      );

      const alert = screen.getByTestId('evidenceFactsAlert-a1');
      TRAIL_EVIDENCE_FIELDS.forEach(({ key }) => {
        expect(within(alert).getByText(`value of ${key}`)).toBeInTheDocument();
        expect(alert).not.toHaveTextContent(`${key}:`);
      });
      expect(within(alert).getByText('Event code')).toBeInTheDocument();
      expect(within(alert).getByText('Source IP')).toBeInTheDocument();
      expect(within(alert).getByText('Cloud region')).toBeInTheDocument();
    });

    it('shows a field key this UI does not know as it is', () => {
      renderFacts(
        emptyDetails({
          alerts: [{ alertId: 'a1', fields: [{ key: 'field_from_the_future', value: 'v' }] }],
          alertCount: 1,
        })
      );

      expect(
        within(screen.getByTestId('evidenceFactsAlert-a1')).getByText('field_from_the_future')
      ).toBeInTheDocument();
    });

    it('skips a field whose value is empty or not a string', () => {
      renderFacts(
        emptyDetails({
          alerts: [
            {
              alertId: 'a1',
              fields: [
                { key: 'event_action', value: '' },
                { key: 'user_name', value: 42 as never },
                { key: 'host_name', value: 'h1' },
              ],
            },
          ],
          alertCount: 1,
        })
      );

      const alert = screen.getByTestId('evidenceFactsAlert-a1');
      expect(within(alert).queryByText('Event action')).not.toBeInTheDocument();
      expect(within(alert).queryByText('User name')).not.toBeInTheDocument();
      expect(within(alert).getByText('h1')).toBeInTheDocument();
    });

    it('shows only the alerts of the given ids', () => {
      renderFacts(evidenceNode().details, ['a2']);

      expect(screen.queryByTestId('evidenceFactsAlert-a1')).not.toBeInTheDocument();
      expect(screen.getByTestId('evidenceFactsAlert-a2')).toBeInTheDocument();
    });

    it('shows all the alerts when no ids are given', () => {
      renderFacts(evidenceNode().details);

      expect(screen.getByTestId('evidenceFactsAlert-a1')).toBeInTheDocument();
      expect(screen.getByTestId('evidenceFactsAlert-a2')).toBeInTheDocument();
    });

    it('shows no alert when the given ids are none', () => {
      renderFacts(evidenceNode().details, []);

      expect(screen.queryByTestId('evidenceFactsAlert-a1')).not.toBeInTheDocument();
      expect(screen.queryByTestId('evidenceFactsAlerts')).not.toBeInTheDocument();
    });

    it('still shows the run-level facts when no alert of the group is on the node', () => {
      renderFacts(evidenceNode().details, ['not-on-the-node']);

      expect(screen.getByTestId('evidenceFactsRuleName')).toBeInTheDocument();
      expect(screen.queryByTestId('evidenceFactsAlerts')).not.toBeInTheDocument();
    });

    it('says when the details cover only some of the alerts', () => {
      renderFacts({ ...evidenceNode().details, alertCount: 250, truncated: true });

      expect(screen.getByTestId('evidenceFactsTruncated')).toHaveTextContent(
        'Details are shown for the first 2 of 250 alerts.'
      );
    });

    it('does not say so when the details cover all the alerts', () => {
      renderFacts(evidenceNode().details);

      expect(screen.queryByTestId('evidenceFactsTruncated')).not.toBeInTheDocument();
    });
  });

  describe('text from alerts and runs stays text', () => {
    it.each([
      ['an HTML value', HOSTILE_HTML],
      ['a markdown link value', MARKDOWN_LINK],
    ])('renders %s as literal characters in a field', (_name, value) => {
      const { container } = renderFacts(
        emptyDetails({
          alerts: [{ alertId: 'a1', fields: [{ key: 'process_command_line', value }] }],
          alertCount: 1,
        })
      );

      expect(within(screen.getByTestId('evidenceFactsAlert-a1')).getByText(value)).toBeVisible();
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('a')).toBeNull();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('renders hostile text of every other source as literal characters', () => {
      const { container } = renderFacts({
        rule: { name: HOSTILE_HTML, severity: MARKDOWN_LINK, type: HOSTILE_HTML },
        prevalence: {
          totalAlerts: 1,
          uniqueSources: 1,
          uniqueActors: 1,
          topSources: [{ name: MARKDOWN_LINK, alerts: 1 }],
        },
        closeHistory: { totalClosed: 1, falsePositives: 1, reasons: [HOSTILE_HTML, MARKDOWN_LINK] },
        entities: [
          { id: HOSTILE_HTML, name: MARKDOWN_LINK, type: HOSTILE_HTML },
          { id: MARKDOWN_LINK, name: HOSTILE_HTML },
        ],
        alerts: [
          {
            alertId: HOSTILE_HTML,
            fields: [{ key: HOSTILE_HTML, value: HOSTILE_HTML }],
            relatedSummary: `${HOSTILE_HTML} ${MARKDOWN_LINK}`,
            relatedCount: 1,
          },
        ],
        alertCount: 1,
      });

      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('a')).toBeNull();
      expect(screen.getByTestId('evidenceFacts').textContent).toContain(HOSTILE_HTML);
      expect(screen.getByTestId('evidenceFacts').textContent).toContain(MARKDOWN_LINK);
    });

    it('renders the name and the type of an entity as literal characters', () => {
      const { container } = renderFacts(
        emptyDetails({
          entities: [
            { id: 'e1', name: HOSTILE_HTML, type: MARKDOWN_LINK },
            { id: 'e2', name: MARKDOWN_LINK },
          ],
        })
      );

      const row = screen.getByTestId('evidenceFactsEntities');
      expect(
        within(row)
          .getAllByRole('listitem')
          .map(({ textContent }) => textContent)
      ).toEqual([`${HOSTILE_HTML} (${MARKDOWN_LINK})`, MARKDOWN_LINK]);
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('a')).toBeNull();
    });
  });
});
