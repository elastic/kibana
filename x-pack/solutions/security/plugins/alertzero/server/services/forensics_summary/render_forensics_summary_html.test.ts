/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * @jest-environment jsdom
 */
// The sanitiser the card runs the summary through, DOMPurify, needs a DOM.

import {
  CUSTOM_CONTENT_MAX_HEIGHT,
  CUSTOM_CONTENT_MAX_TEMPLATE_BYTES,
  CUSTOM_CONTENT_MIN_HEIGHT,
} from '@kbn/custom-content-common';
import { sanitizeHtml } from '@kbn/custom-content-renderer';
import { falsePositiveInputs, fixtureInputs } from './__fixtures__/forensics_summary_inputs';
import { estimateForensicsSummaryHeight } from './estimate_forensics_summary_height';
import { renderForensicsSummaryHtml } from './render_forensics_summary_html';
import { buildForensicsSummaryViewModel } from './view_model';

const fixtureViewModel = buildForensicsSummaryViewModel(fixtureInputs);
const emptyViewModel = buildForensicsSummaryViewModel({ proposals: [], alerts: [] });
const falsePositiveViewModel = buildForensicsSummaryViewModel(falsePositiveInputs);

const textOf = (html: string): string =>
  (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '').replace(/\s+/g, ' ');

describe('renderForensicsSummaryHtml', () => {
  it('renders every section of the card', () => {
    const text = textOf(renderForensicsSummaryHtml(fixtureViewModel).html);
    expect(text).toContain('Elastic Security · Forensics Watch → Endpoint Analysis');
    expect(text).toContain('Searched 08:00–10:00 UTC3 correlated alerts');
    expect(text).toContain('Decide 3 proposals Respond');
    expect(text).not.toContain('Analyzed');
    expect(text).toContain('win-fin-07');
    expect(text).toContain('Confirmed incident');
    expect(text).toContain('What happened');
    expect(text).toContain('1 awaiting');
    expect(text).toContain('Kill chain 4 of 14 MITRE ATT&CK tactics');
    expect(text).toContain('Close the attack and its 3 alerts');
    expect(text).toContain('Awaiting approval');
    expect(text).toContain('closes up to 3 alerts');
    expect(text).toContain('Timeline 2 events over 3 minutes on win-fin-07');
    expect(text).toContain('Entities from the indicators');
    expect(text).toContain('Indicators 8 extracted');
    expect(text).toContain('An approved close closes the attack and up to 3 alerts');
  });

  it('labels every time it shows as UTC', () => {
    const text = textOf(renderForensicsSummaryHtml(fixtureViewModel).html);
    expect(text).toContain('Searched 08:00–10:00 UTC');
    expect(text).toContain('expires 2026-11-03 10:15 UTC');
    // The axis ticks, the event list and the events' tooltips.
    expect(text).toContain('08:12:03 UTC');
    expect(text).toContain('08:14:40 UTC');
    // No time anywhere without its zone.
    expect(text).not.toMatch(/\d{2}:\d{2}(:\d{2})?(?! UTC|–)\b(?!:)/);
  });

  it('shows both dates for a search window that spans days', () => {
    const viewModel = buildForensicsSummaryViewModel({
      ...fixtureInputs,
      timeline: {
        events: fixtureInputs.timeline?.events ?? [],
        window: { start: '2026-11-01T22:00:00Z', end: '2026-11-02T10:00:00Z' },
      },
    });
    expect(textOf(renderForensicsSummaryHtml(viewModel).html)).toContain(
      'Searched 2026-11-01 22:00 – 2026-11-02 10:00 UTC'
    );
  });

  it('renders a card for an analysis that left no evidence', () => {
    const { html } = renderForensicsSummaryHtml(emptyViewModel);
    const text = textOf(html);
    expect(text).toContain('Endpoint analysis');
    expect(html).toContain('<span class="badge hollow">No verdict</span>');
    expect(text).toContain('No endpoint evidence');
    expect(text).toContain('Endpoint Analysis proposed nothing for this host.');
    expect(text).not.toContain('Kill chain');
    expect(text).not.toContain('Timeline');
    expect(text).not.toContain('Alerts in this attack');
  });

  it('renders a false positive with no endpoint evidence around its attack and close question', () => {
    const { html } = renderForensicsSummaryHtml(falsePositiveViewModel);
    const text = textOf(html);
    expect(html).toContain('<span class="badge success">Not an incident</span>');
    expect(text).toContain('Supervised');
    expect(text).toContain('Encoded PowerShell on build-agent-03');
    expect(text).toContain(
      'No endpoint evidence: Endpoint Analysis attached no timeline or indicators and resolved no host.'
    );
    expect(text).toContain('47medium');
    expect(text).toContain('Kill chain 2 of 14 MITRE ATT&CK tactics');
    expect(text).toContain('Decide 1 proposal');
    expect(text).toContain(
      'Close as a false positive: the activity is the scheduled packaging job.'
    );
    expect(text).toContain('closes up to 2 alerts');
    expect(html).toContain('<details class="alerts" open>');
    expect(text).toContain('An approved close closes the attack and up to 2 alerts');
    expect(text).not.toContain('Searched');
    expect(text).not.toContain('Timeline');
    expect(text).not.toContain('Entities');
    expect(text).not.toContain('Indicators');
  });

  it('opens the alerts under the decisions only while a close awaits one', () => {
    const { html } = renderForensicsSummaryHtml(fixtureViewModel);
    expect(html).toContain('<details class="alerts" open>');
    expect(html.indexOf('Alerts in this attack')).toBeLessThan(html.indexOf('<h2>Timeline'));
    const decided = buildForensicsSummaryViewModel({
      ...fixtureInputs,
      proposals: fixtureInputs.proposals.map((proposal) => ({
        ...proposal,
        status: 'succeeded' as const,
      })),
    });
    const decidedHtml = renderForensicsSummaryHtml(decided).html;
    expect(decidedHtml).toContain('<details class="alerts">');
    expect(decidedHtml.indexOf('Alerts in this attack')).toBeGreaterThan(
      decidedHtml.indexOf('<h2>Timeline')
    );
  });

  it('shows an analysis that returned unclear apart from one that never ran', () => {
    const unclear = buildForensicsSummaryViewModel({ ...fixtureInputs, verdict: 'unclear' });
    expect(renderForensicsSummaryHtml(unclear).html).toContain(
      '<span class="badge warning">Unclear</span>'
    );
    const notRun = buildForensicsSummaryViewModel({ ...fixtureInputs, verdict: undefined });
    expect(renderForensicsSummaryHtml(notRun).html).toContain(
      '<span class="badge hollow">No verdict</span>'
    );
  });

  it('counts only proposals awaiting an analyst as awaiting, and names running and settled ones', () => {
    const withStatuses = (statuses: Array<'pending' | 'executing' | 'succeeded'>) =>
      textOf(
        renderForensicsSummaryHtml(
          buildForensicsSummaryViewModel({
            ...fixtureInputs,
            proposals: fixtureInputs.proposals.map((proposal, index) => ({
              ...proposal,
              status: statuses[index],
            })),
          })
        ).html
      );
    expect(withStatuses(['pending', 'executing', 'succeeded'])).toContain('1awaiting decision ');
    expect(withStatuses(['pending', 'pending', 'succeeded'])).toContain('2awaiting decisions');
    expect(withStatuses(['executing', 'executing', 'succeeded'])).toContain('2running');
    expect(withStatuses(['succeeded', 'succeeded', 'succeeded'])).toContain('3settled');
  });

  it('says how many proposals the list leaves out', () => {
    const { html } = renderForensicsSummaryHtml(
      buildForensicsSummaryViewModel({ ...fixtureInputs, proposalTotal: 60 })
    );
    const text = textOf(html);
    expect(text).toContain('Decide 3 of 60 proposals, open ones first');
    expect(text).toContain('57 more settled');
    expect(text).not.toContain('more open');
    expect(html).toContain('aria-label="1 of 60 proposals need a decision, 0 running"');
  });

  it('tells open proposals past the list apart from the settled ones', () => {
    const { html } = renderForensicsSummaryHtml(
      buildForensicsSummaryViewModel({ ...fixtureInputs, proposalTotal: 60, openTotal: 51 })
    );
    const text = textOf(html);
    expect(text).toContain('51open');
    expect(text).toContain('1 awaiting');
    expect(text).toContain('50 more open');
    expect(text).toContain('7 more settled');
    expect(html).toContain(
      'aria-label="51 of 60 proposals open; of those listed, 1 awaiting a decision, 0 running"'
    );
  });

  it('marks detected tactics without relying on color, and names them', () => {
    const { html } = renderForensicsSummaryHtml(fixtureViewModel);
    const detected = fixtureViewModel.killChain.filter(({ detected: on }) => on);
    const names = detected.map(({ name }) => name).join(', ');
    expect(html.match(/<li class="on" title="[^"]+ \(detected\)">/g)).toHaveLength(detected.length);
    expect(html).toContain(
      `aria-label="MITRE ATT&amp;CK tactics detected in this attack: ${names}"`
    );
    // The column labels clip on a narrow card, so the names are also printed in full.
    expect(textOf(html)).toContain(`Detected: ${names}`);
  });

  it('says the scope has no hosts, identities or IPs, not that nothing was extracted', () => {
    const { html } = renderForensicsSummaryHtml(
      buildForensicsSummaryViewModel({
        proposals: [],
        alerts: [],
        iocs: { shas: [{ value: 'a'.repeat(64) }] },
      })
    );
    const text = textOf(html);
    expect(text).toContain('no hosts, identities or IPs');
    expect(text).toContain('Indicators 1 extracted');
  });

  it('describes the events it lists, with the host of each when they span several', () => {
    const events = Array.from({ length: 10 }, (_, index) => ({
      timestamp: `2026-11-02T08:${String(10 + index).padStart(2, '0')}:00Z`,
      host: index % 2 ? 'win-fin-08' : 'win-fin-07',
      description: `event ${index}`,
    }));
    const { html } = renderForensicsSummaryHtml(
      buildForensicsSummaryViewModel({ ...fixtureInputs, timeline: { events } })
    );
    const text = textOf(html);
    expect(text).toContain('Timeline 8 of 10 events shown over 7 minutes on 2 hosts');
    expect(html).toContain('<span class="event-host">win-fin-08</span>event 1');
  });

  it('draws no edge claiming how the indicators relate to the host', () => {
    const { html } = renderForensicsSummaryHtml(fixtureViewModel);
    expect(html).not.toContain('class="edge');
    for (const claim of ['ran as', 'connected', 'reached']) {
      expect(textOf(html)).not.toContain(claim);
    }
  });

  it('escapes data, including braces, so neither markup nor a template survives', () => {
    const { html } = renderForensicsSummaryHtml(
      buildForensicsSummaryViewModel({
        ...fixtureInputs,
        summary: '<img src=x onerror=alert(1)> {{ steps.secret }}',
      })
    );
    expect(html).not.toContain('<img');
    expect(html).not.toContain('{{ steps.secret');
    expect(html).toContain('&lt;img');
    expect(html).toContain('&#123;&#123; steps.secret }}');
  });

  it('declares a height within the renderer bounds that grows with the content', () => {
    const full = renderForensicsSummaryHtml(fixtureViewModel).height;
    const falsePositive = renderForensicsSummaryHtml(falsePositiveViewModel).height;
    const empty = renderForensicsSummaryHtml(emptyViewModel).height;
    expect(empty).toBeGreaterThanOrEqual(CUSTOM_CONTENT_MIN_HEIGHT);
    expect(falsePositive).toBeGreaterThan(empty);
    expect(full).toBeGreaterThan(falsePositive);
    expect(full).toBeLessThanOrEqual(CUSTOM_CONTENT_MAX_HEIGHT);
  });

  // Measured with the renderer's styles in a 768 px Chromium frame, in the sandbox's fallback font.
  // The full card is taller than the renderer allows, so it is declared at the maximum and scrolls.
  it('declares at least the height the card measures in the chat frame', () => {
    expect(renderForensicsSummaryHtml(emptyViewModel).height).toBeGreaterThanOrEqual(434);
    expect(renderForensicsSummaryHtml(falsePositiveViewModel).height).toBeGreaterThanOrEqual(857);
    expect(estimateForensicsSummaryHeight(fixtureViewModel)).toBeGreaterThanOrEqual(1498);
  });

  it('lets the body grow with the card, so the frame padding stays below the last section', () => {
    const { html } = renderForensicsSummaryHtml(fixtureViewModel);
    expect(html).toContain('body{height:auto;min-height:100%}');
  });

  it('colors only with theme tokens and their mixes, except the documented light-dark pairs', () => {
    const { html } = renderForensicsSummaryHtml(fixtureViewModel);
    const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    const hexColors = css.match(/#[0-9a-f]{3,8}\b/gi) ?? [];
    const lightDarkColors = (css.match(/light-dark\([^)]*\)/g) ?? [])
      .join(' ')
      .match(/#[0-9a-f]{3,8}\b/gi);
    expect(hexColors.length).toBeGreaterThan(0);
    expect(hexColors).toEqual(lightDarkColors);
    expect(html.slice(html.indexOf('</style>'))).not.toMatch(/[^&]#[0-9a-f]{6}\b/i);
  });

  it('stays well under the template size limit', () => {
    const { html } = renderForensicsSummaryHtml(fixtureViewModel);
    expect(Buffer.byteLength(html, 'utf8')).toBeLessThan(CUSTOM_CONTENT_MAX_TEMPLATE_BYTES / 10);
  });

  it.each([
    ['a confirmed incident', fixtureViewModel],
    ['a false positive', falsePositiveViewModel],
    ['an analysis with nothing', emptyViewModel],
  ])('passes %s through the sanitiser unchanged, so the card shows everything', (_, viewModel) => {
    const { html } = renderForensicsSummaryHtml(viewModel);
    const bodyOf = (document: string) =>
      new DOMParser().parseFromString(document, 'text/html').body.innerHTML;

    expect(bodyOf(sanitizeHtml(html))).toBe(bodyOf(html));
  });
});
