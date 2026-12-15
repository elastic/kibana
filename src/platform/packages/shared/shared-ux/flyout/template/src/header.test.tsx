/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FlyoutTemplate } from './flyout_template';

jest.mock('@elastic/apm-rum');

const noop = () => {};

const renderTemplate = (ui: React.ReactElement) => render(ui);

const ThrowOnRender = () => {
  throw new Error('intentional render error');
};

describe('FlyoutTemplate header title icon and description', () => {
  it('catches a throwing header child and shows the error fallback without crashing the flyout', () => {
    jest.spyOn(console, 'error').mockImplementation(noop);
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never" data-test-subj="myFlyout">
        <FlyoutTemplate.Header title="Service inventory" description={<ThrowOnRender />} />
        <FlyoutTemplate.Body>
          <span>body content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(screen.getByTestId('errorBoundaryFatalHeader')).toBeInTheDocument();
    expect(screen.getByTestId('myFlyoutBody')).toBeInTheDocument();
    jest.restoreAllMocks();
  });

  it('renders the header title as an H2', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header title="Alert details" />
        <FlyoutTemplate.Body>
          <span>content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    const title = screen.getByRole('heading', { level: 2, name: 'Alert details' });
    expect(title).toBeInTheDocument();
  });

  it('renders the header title in the heading element set by titleElement', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header title="Alert details" titleElement="h3" />
        <FlyoutTemplate.Body>
          <span>content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    const title = screen.getByRole('heading', { level: 3, name: 'Alert details' });
    expect(title.id).toMatch(/^flyoutTemplateTitle/);
    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument();
  });

  it('assigns a generated id to the visible header title for flyout labeling', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never" aria-label="Hidden override">
        <FlyoutTemplate.Header title="Alert details" />
        <FlyoutTemplate.Body>
          <span>content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    const title = screen.getByRole('heading', { level: 2, name: 'Alert details' });
    expect(title.id).toMatch(/^flyoutTemplateTitle/);
  });

  it('renders a link title inside the H2 heading', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header title={<a href="#details">Alert details</a>} />
        <FlyoutTemplate.Body>
          <span>content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    const title = screen.getByRole('heading', { level: 2, name: 'Alert details' });
    expect(within(title).getByRole('link', { name: 'Alert details' })).toHaveAttribute(
      'href',
      '#details'
    );
    expect(title).toHaveStyleRule('font-weight', 'inherit', { target: / a$/ });
    expect(title).toHaveStyleRule('font-weight', 'inherit', { target: / button$/ });
  });

  it('reveals a string title from the truncated collapsed heading', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header title="Alert details" collapsed={true} />
        <FlyoutTemplate.Body>
          <span>content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(screen.getByRole('heading', { level: 2 })).toHaveAttribute('title', 'Alert details');
  });

  it('leaves a node title untitled when collapsed even with titleText, so its own tooltip is not covered', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header
          title={<a href="#details">Alert details</a>}
          titleText="Alert details"
          collapsed={true}
        />
        <FlyoutTemplate.Body>
          <span>content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(screen.getByRole('heading', { level: 2 })).not.toHaveAttribute('title');
  });

  it('leaves the collapsed heading untitled when a node title has no titleText', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header title={<a href="#details">Alert details</a>} collapsed={true} />
        <FlyoutTemplate.Body>
          <span>content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(screen.getByRole('heading', { level: 2 })).not.toHaveAttribute('title');
  });

  it('prefers titleText over a string title for the collapsed reveal', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header
          title="Alert details"
          titleText="Full alert details"
          collapsed={true}
        />
        <FlyoutTemplate.Body>
          <span>content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(screen.getByRole('heading', { level: 2 })).toHaveAttribute(
      'title',
      'Full alert details'
    );
  });

  const body = (
    <FlyoutTemplate.Body>
      <span>content</span>
    </FlyoutTemplate.Body>
  );

  it('renders a decorative title icon when no tooltip is given', () => {
    const { container } = renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header title="Alert details" titleIcon="warning" />
        {body}
      </FlyoutTemplate>
    );

    expect(container.querySelector('[data-euiicon-type="warning"]')).toHaveAttribute(
      'aria-hidden',
      'true'
    );
    expect(container.querySelector('.euiToolTipAnchor')).toBeNull();
  });

  it('renders the title icon as a focusable tooltip anchor, defaulting to the info icon', () => {
    const { container } = renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header title="Alert details" titleTooltip="Extra context" />
        {body}
      </FlyoutTemplate>
    );

    const anchor = container.querySelector('.euiToolTipAnchor');
    expect(anchor).not.toBeNull();
    expect(anchor?.querySelector('[data-euiicon-type="info"]')).toHaveAttribute('tabindex', '0');
  });

  it('keeps the generated title id on the heading when a title icon is present', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header title="Alert details" titleIcon="info" />
        {body}
      </FlyoutTemplate>
    );

    const heading = screen.getByRole('heading', { level: 2, name: 'Alert details' });
    expect(heading.id).toMatch(/^flyoutTemplateTitle/);
  });

  it('renders no title icon by default', () => {
    const { container } = renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header title="Alert details" />
        {body}
      </FlyoutTemplate>
    );

    expect(container.querySelector('[data-euiicon-type]')).toBeNull();
  });

  it('renders a loading spinner beside the title, outside the heading', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header title="Alert details" isLoading />
        {body}
      </FlyoutTemplate>
    );

    const spinner = screen.getByTestId('flyoutHeaderTitleLoading');
    expect(spinner).toHaveAttribute('aria-label', 'Loading');
    expect(screen.getByRole('heading', { level: 2, name: 'Alert details' })).not.toContainElement(
      spinner
    );
  });

  it('names the loading spinner with loadingLabel', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header title="Alert details" isLoading loadingLabel="Syncing attachments" />
        {body}
      </FlyoutTemplate>
    );

    expect(screen.getByTestId('flyoutHeaderTitleLoading')).toHaveAttribute(
      'aria-label',
      'Syncing attachments'
    );
  });

  it('renders no loading spinner by default', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header title="Alert details" />
        {body}
      </FlyoutTemplate>
    );

    expect(screen.queryByTestId('flyoutHeaderTitleLoading')).not.toBeInTheDocument();
  });

  it('renders the description below the title', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header title="Alert details" description="Mar 30, 2022 @ 10:01:21.313" />
        {body}
      </FlyoutTemplate>
    );

    expect(screen.getByText('Mar 30, 2022 @ 10:01:21.313')).toBeInTheDocument();
  });

  it('does not wrap the description in a paragraph, so block content stays valid', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header
          title="Alert details"
          description={<div data-test-subj="blockDescription">block content</div>}
        />
        {body}
      </FlyoutTemplate>
    );

    expect(screen.getByTestId('blockDescription').closest('p')).toBeNull();
  });

  it('omits the description when it resolves falsy', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never" data-test-subj="myFlyout">
        <FlyoutTemplate.Header title="Alert details" description={false && 'hidden'} />
        {body}
      </FlyoutTemplate>
    );

    expect(screen.getByTestId('myFlyoutHeader').textContent).toBe('Alert details');
  });
});

describe('FlyoutTemplate header blocks', () => {
  const body = (
    <FlyoutTemplate.Body>
      <span>content</span>
    </FlyoutTemplate.Body>
  );

  const renderHeader = (children: React.ReactNode, headerProps = {}) =>
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never" data-test-subj="myFlyout">
        <FlyoutTemplate.Header title="Alert details" {...headerProps}>
          {children}
        </FlyoutTemplate.Header>
        {body}
      </FlyoutTemplate>
    );

  /** Builds `count` badges labelled `Badge 1..count`. */
  const badges = (count: number) =>
    Array.from({ length: count }, (_, index) => (
      <FlyoutTemplate.Header.Badge key={index}>{`Badge ${index + 1}`}</FlyoutTemplate.Header.Badge>
    ));

  it('derives the meta and info block test subjects from the header test subject', () => {
    renderHeader(
      <>
        <FlyoutTemplate.Header.MetaBlock title="Owner">Platform</FlyoutTemplate.Header.MetaBlock>
        <FlyoutTemplate.Header.InfoBlock title="Risk score">90</FlyoutTemplate.Header.InfoBlock>
      </>
    );

    expect(screen.getByTestId('myFlyoutHeaderMetaBlocks')).toHaveTextContent('Platform');
    expect(screen.getByTestId('myFlyoutHeaderInfoBlocks')).toHaveTextContent('90');
  });

  it('renders a MetaBlock as a title/value pair', () => {
    renderHeader(
      <FlyoutTemplate.Header.MetaBlock title="Last updated" data-test-subj="metaUpdated">
        Dec 3, 2025
      </FlyoutTemplate.Header.MetaBlock>
    );

    expect(screen.getByTestId('metaUpdated')).toHaveTextContent('Last updated');
    expect(screen.getByTestId('metaUpdated')).toHaveTextContent('Dec 3, 2025');
  });

  it('renders an InfoBlock, forwarding size and color to the value', () => {
    renderHeader(
      <FlyoutTemplate.Header.InfoBlock
        title="Risk score"
        size="xl"
        color="danger"
        data-test-subj="infoRisk"
      >
        90
      </FlyoutTemplate.Header.InfoBlock>
    );

    const block = screen.getByTestId('infoRisk');
    expect(block).toHaveTextContent('Risk score');
    expect(block).toHaveTextContent('90');
  });

  it('renders a Badge with its label, color, and icon', () => {
    const { container } = renderHeader(
      <FlyoutTemplate.Header.Badge color="warning" iconType="warning" data-test-subj="badgeUrgent">
        Urgent
      </FlyoutTemplate.Header.Badge>
    );

    expect(screen.getByTestId('badgeUrgent')).toHaveTextContent('Urgent');
    expect(container.querySelector('[data-euiicon-type="warning"]')).toBeInTheDocument();
  });

  it('groups each part kind into its own slot regardless of JSX order', () => {
    renderHeader(
      <>
        <FlyoutTemplate.Header.InfoBlock title="InfoTitle">
          InfoValue
        </FlyoutTemplate.Header.InfoBlock>
        <FlyoutTemplate.Header.Badge>BadgeLabel</FlyoutTemplate.Header.Badge>
        <FlyoutTemplate.Header.MetaBlock title="MetaTitle">
          MetaValue
        </FlyoutTemplate.Header.MetaBlock>
      </>
    );

    // Authored info, badge, meta; rendered meta, badge, info.
    const text = screen.getByTestId('myFlyoutHeader').textContent ?? '';
    expect(text.indexOf('MetaTitle')).toBeLessThan(text.indexOf('BadgeLabel'));
    expect(text.indexOf('BadgeLabel')).toBeLessThan(text.indexOf('InfoTitle'));
  });

  it('renders all badges inline at the overflow threshold', () => {
    renderHeader(badges(5));

    expect(screen.getByText('Badge 5')).toBeInTheDocument();
    expect(screen.queryByTestId('flyoutHeaderBadgeOverflow')).not.toBeInTheDocument();
  });

  it('collapses badges past the threshold into an overflow popover', async () => {
    renderHeader(badges(6));

    // Four stay inline; the fifth and sixth move behind the overflow badge.
    expect(screen.getByText('Badge 4')).toBeInTheDocument();
    expect(screen.queryByText('Badge 5')).not.toBeInTheDocument();

    const overflow = screen.getByTestId('flyoutHeaderBadgeOverflow');
    expect(overflow).toHaveTextContent('+2 more');

    await userEvent.click(overflow);

    expect(await screen.findByText('Badge 5')).toBeInTheDocument();
    expect(screen.getByText('Badge 6')).toBeInTheDocument();
  });

  it('closes the overflow popover when the collapsed prop hides the header content', async () => {
    const ui = (collapsed: boolean) => (
      <FlyoutTemplate onClose={noop} session="never" data-test-subj="myFlyout">
        <FlyoutTemplate.Header title="Alert details" collapsed={collapsed}>
          {badges(6)}
        </FlyoutTemplate.Header>
        {body}
      </FlyoutTemplate>
    );
    const { rerender } = renderTemplate(ui(false));
    const trigger = screen.getByRole('button', { name: 'Show 2 more badges' });

    await userEvent.click(trigger);
    const panel = await screen.findByTestId('flyoutHeaderBadgeOverflowPanel');
    await waitFor(() => expect(panel).toHaveAttribute('data-popover-open', 'true'));

    rerender(ui(true));

    expect(screen.queryByTestId('flyoutHeaderBadgeOverflowPanel')).not.toBeInTheDocument();
  });

  it('places the blocks inside the collapsible region', () => {
    renderHeader(
      <>
        <FlyoutTemplate.Header.MetaBlock title="Owner">Platform</FlyoutTemplate.Header.MetaBlock>
        <FlyoutTemplate.Header.Badge>Urgent</FlyoutTemplate.Header.Badge>
        <FlyoutTemplate.Header.InfoBlock title="Risk">90</FlyoutTemplate.Header.InfoBlock>
      </>
    );

    const region = screen.getByTestId('flyoutHeaderCollapsibleRegion');
    expect(region).toHaveTextContent('Owner');
    expect(region).toHaveTextContent('Urgent');
    expect(region).toHaveTextContent('Risk');
  });

  it('forwards a custom data attribute and an EuiBadge prop through the Badge part', () => {
    renderHeader(
      <FlyoutTemplate.Header.Badge
        data-foo="badgeFoo"
        data-test-subj="badgeUrgent"
        title="Needs attention"
      >
        Urgent
      </FlyoutTemplate.Header.Badge>
    );

    const badge = screen.getByTestId('badgeUrgent');
    expect(badge).toHaveAttribute('data-foo', 'badgeFoo');
    expect(badge).toHaveAttribute('title', 'Needs attention');
  });

  it('gives a tooltipped, non-interactive badge a tab stop and shows the tooltip on focus', async () => {
    renderHeader(
      <FlyoutTemplate.Header.Badge toolTipContent="More context" data-test-subj="badgeInfo">
        Info
      </FlyoutTemplate.Header.Badge>
    );

    const badge = screen.getByTestId('badgeInfo');
    expect(badge).toHaveAttribute('tabindex', '0');

    act(() => badge.focus());

    expect(await screen.findByRole('tooltip')).toHaveTextContent('More context');
  });

  it('adds no tab stop to a badge without a tooltip or to a tooltipped link badge', () => {
    renderHeader(
      <>
        <FlyoutTemplate.Header.Badge data-test-subj="badgePlain">Plain</FlyoutTemplate.Header.Badge>
        <FlyoutTemplate.Header.Badge
          href="#details"
          toolTipContent="Go to details"
          data-test-subj="badgeLink"
        >
          Link
        </FlyoutTemplate.Header.Badge>
      </>
    );

    expect(screen.getByTestId('badgePlain')).not.toHaveAttribute('tabindex');
    expect(screen.getByTestId('badgeLink')).not.toHaveAttribute('tabindex');
  });

  it('renders an onClick badge as a button and calls onClick when clicked', async () => {
    const onClick = jest.fn();
    renderHeader(
      <FlyoutTemplate.Header.Badge onClick={onClick} onClickAriaLabel="Open details">
        Details
      </FlyoutTemplate.Header.Badge>
    );

    await userEvent.click(screen.getByRole('button', { name: 'Open details' }));

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('forwards a custom data attribute through the MetaBlock part', () => {
    renderHeader(
      <FlyoutTemplate.Header.MetaBlock
        title="Last updated"
        data-foo="metaFoo"
        data-test-subj="metaUpdated"
      >
        Dec 3, 2025
      </FlyoutTemplate.Header.MetaBlock>
    );

    const block = screen.getByTestId('metaUpdated');
    expect(block).toHaveAttribute('data-foo', 'metaFoo');
    expect(block).toHaveTextContent('Last updated');
  });

  it('forwards a custom data attribute through the InfoBlock part', () => {
    renderHeader(
      <FlyoutTemplate.Header.InfoBlock
        title="Risk score"
        data-foo="infoFoo"
        data-test-subj="infoRisk"
      >
        90
      </FlyoutTemplate.Header.InfoBlock>
    );

    const block = screen.getByTestId('infoRisk');
    expect(block).toHaveAttribute('data-foo', 'infoFoo');
    expect(block).toHaveTextContent('Risk score');
  });

  it('hides the blocks from assistive tech when the header is collapsed', () => {
    renderHeader(
      <>
        <FlyoutTemplate.Header.MetaBlock title="Owner">Platform</FlyoutTemplate.Header.MetaBlock>
        <FlyoutTemplate.Header.Badge>Urgent</FlyoutTemplate.Header.Badge>
      </>,
      { collapsed: true }
    );

    expect(screen.getByTestId('flyoutHeaderCollapsibleRegion')).toHaveAttribute(
      'aria-hidden',
      'true'
    );
  });
});
