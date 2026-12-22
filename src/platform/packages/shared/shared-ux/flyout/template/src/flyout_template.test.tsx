/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen } from '@testing-library/react';

const mockEuiFlyout = jest.fn();

// EUI's test-env `EuiFlyout` renders a stub that keeps only `data-test-subj`, `role`, and
// `onKeyDown`, so a prop the root forwards is not observable in the DOM. Record the props and
// delegate to that stub: forwarding is the template's half of the contract, rendering is EUI's.
jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual('@elastic/eui');
  const react = jest.requireActual('react');
  return {
    ...actual,
    EuiFlyout: react.forwardRef((props: Record<string, unknown>, ref: unknown) => {
      mockEuiFlyout(props);
      return react.createElement(actual.EuiFlyout, { ...props, ref });
    }),
  };
});

// eslint-disable-next-line @kbn/compat/import-order
import { FlyoutTemplate } from './flyout_template';

const noop = () => {};

const renderTemplate = (ui: React.ReactElement) => render(ui);

/** Props the template handed to `EuiFlyout` on the most recent render. */
const forwardedProps = () => mockEuiFlyout.mock.calls[mockEuiFlyout.mock.calls.length - 1][0];

describe('FlyoutTemplate', () => {
  beforeEach(() => {
    mockEuiFlyout.mockClear();
  });

  it('renders header, body, and footer zones', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never" data-test-subj="myFlyout">
        <FlyoutTemplate.Header title="Service inventory" />
        <FlyoutTemplate.Body>
          <span>summary content</span>
        </FlyoutTemplate.Body>
        <FlyoutTemplate.Footer>
          <FlyoutTemplate.Footer.PrimaryAction label="Save" onClick={noop} />
        </FlyoutTemplate.Footer>
      </FlyoutTemplate>
    );

    expect(screen.getByTestId('myFlyoutHeader')).toBeInTheDocument();
    expect(screen.getByTestId('myFlyoutBody')).toBeInTheDocument();
    expect(screen.getByTestId('myFlyoutFooter')).toBeInTheDocument();
    expect(screen.getByText('summary content')).toBeInTheDocument();
  });

  it('accepts id/hasChildBackground/outsideClickCloses/focusTrapProps/closeButtonProps without altering zone rendering', () => {
    const focusTrapProps = { shards: [] };
    const closeButtonProps = { 'data-test-subj': 'myCloseBtn' } as const;
    renderTemplate(
      <FlyoutTemplate
        onClose={noop}
        session="never"
        id="passthrough-flyout"
        hasChildBackground
        outsideClickCloses={false}
        focusTrapProps={focusTrapProps}
        closeButtonProps={closeButtonProps}
        data-test-subj="myFlyout"
      >
        <FlyoutTemplate.Header title="Title" />
        <FlyoutTemplate.Body>
          <span>body content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(screen.getByTestId('myFlyoutHeader')).toBeInTheDocument();
    expect(screen.getByTestId('myFlyoutBody')).toBeInTheDocument();
    expect(screen.getByText('body content')).toBeInTheDocument();
    // The EUI Jest mock doesn't forward id or closeButtonProps onto the DOM;
    // assert the root flyout rendered and the default close button is still present.
    expect(screen.getByTestId('myFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('euiFlyoutCloseButton')).toBeInTheDocument();
  });

  it('accepts resizable/minWidth/onResize/ownFocus/onActive without altering zone rendering', () => {
    const onResize = jest.fn();
    const onActive = jest.fn();
    renderTemplate(
      <FlyoutTemplate
        onClose={noop}
        session="never"
        resizable
        minWidth={400}
        onResize={onResize}
        ownFocus={false}
        onActive={onActive}
        data-test-subj="resizableFlyout"
      >
        <FlyoutTemplate.Header title="Resizable" />
        <FlyoutTemplate.Body>
          <span>content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(screen.getByTestId('resizableFlyoutHeader')).toBeInTheDocument();
    expect(screen.getByTestId('resizableFlyoutBody')).toBeInTheDocument();
    expect(screen.getByText('content')).toBeInTheDocument();
    expect(onResize).not.toHaveBeenCalled();
    expect(onActive).not.toHaveBeenCalled();
  });

  it('is valid without a header (body is the only required zone)', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(noop);
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Body>
          <span>content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(screen.getByText('content')).toBeInTheDocument();
    expect(warn).not.toHaveBeenCalledWith('[FlyoutTemplate] A <FlyoutTemplate.Body> is required.');
    warn.mockRestore();
  });

  it('warns and renders only the first zone when a singleton zone is duplicated', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(noop);
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header title="First title" />
        <FlyoutTemplate.Header title="Second title" />
        <FlyoutTemplate.Body>
          <span>content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(warn).toHaveBeenCalledWith(
      '[FlyoutTemplate] Multiple <FlyoutTemplate.Header> zones provided; rendering only the first.'
    );
    expect(screen.getByRole('heading', { level: 2, name: 'First title' })).toBeInTheDocument();
    expect(screen.queryByText('Second title')).not.toBeInTheDocument();
    warn.mockRestore();
  });

  it('declarative zone components render nothing on their own', () => {
    const { container } = render(
      <div>
        <FlyoutTemplate.Header title="orphan" />
        <FlyoutTemplate.Footer.PrimaryAction label="orphan" onClick={noop} />
      </div>
    );
    expect(container.firstChild).toBeEmptyDOMElement();
  });

  it('forwards a custom data attribute and className to EuiFlyout', () => {
    renderTemplate(
      <FlyoutTemplate
        onClose={noop}
        session="never"
        className="myFlyoutClass"
        data-foo="flyoutRoot"
        data-test-subj="myFlyout"
      >
        <FlyoutTemplate.Header title="Title" />
        <FlyoutTemplate.Body>
          <span>body content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(forwardedProps()).toMatchObject({
      'data-foo': 'flyoutRoot',
      className: 'myFlyoutClass',
      'data-test-subj': 'myFlyout',
    });
  });

  it('forwards EuiFlyout props the root does not name itself', () => {
    renderTemplate(
      <FlyoutTemplate
        onClose={noop}
        session="never"
        maskProps={{ headerZindexLocation: 'above' }}
        pushMinBreakpoint="l"
        includeSelectorInFocusTrap=".myWidget"
      >
        <FlyoutTemplate.Body>
          <span>body content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(forwardedProps()).toMatchObject({
      maskProps: { headerZindexLocation: 'above' },
      pushMinBreakpoint: 'l',
      includeSelectorInFocusTrap: '.myWidget',
    });
  });

  it('names the flyout menu from a string header title', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header title="Service inventory" />
        <FlyoutTemplate.Body>
          <span>body content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(forwardedProps().flyoutMenuProps).toEqual({ title: 'Service inventory' });
  });

  it('names the flyout menu from titleText when the header title is a node', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header
          title={<a href="#service">opbeans-java</a>}
          titleText="opbeans-java"
        />
        <FlyoutTemplate.Body>
          <span>body content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(forwardedProps().flyoutMenuProps).toEqual({ title: 'opbeans-java' });
  });

  it('leaves the flyout menu unnamed when a node title has no titleText', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Header title={<a href="#service">opbeans-java</a>} />
        <FlyoutTemplate.Body>
          <span>body content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(forwardedProps().flyoutMenuProps).toBeUndefined();
  });

  it('lets an explicit flyoutMenuProps title win over titleText', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never" flyoutMenuProps={{ title: 'Chosen' }}>
        <FlyoutTemplate.Header title={<span>opbeans-java</span>} titleText="opbeans-java" />
        <FlyoutTemplate.Body>
          <span>body content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(forwardedProps().flyoutMenuProps).toEqual({ title: 'Chosen' });
  });

  it('keeps flyoutMenuDisplayMode template-owned', () => {
    renderTemplate(
      <FlyoutTemplate onClose={noop} session="never">
        <FlyoutTemplate.Body>
          <span>body content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(forwardedProps().flyoutMenuDisplayMode).toBe('auto');
  });

  it('keeps paddingSize template-owned', () => {
    renderTemplate(
      // @ts-expect-error paddingSize is not a root prop
      <FlyoutTemplate onClose={noop} session="never" paddingSize="l">
        <FlyoutTemplate.Body>
          <span>body content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(forwardedProps().paddingSize).toBe('m');
  });

  it('does not forward the template-owned tab props to EuiFlyout', () => {
    renderTemplate(
      <FlyoutTemplate
        onClose={noop}
        session="never"
        tabs={[{ id: 'overview', label: 'Overview' }]}
        defaultSelectedTabId="overview"
        onTabChange={noop}
      >
        <FlyoutTemplate.Header title="Title" />
        <FlyoutTemplate.Body>
          <FlyoutTemplate.Body.TabPanel tabId="overview">content</FlyoutTemplate.Body.TabPanel>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    const props = forwardedProps();
    expect(props).not.toHaveProperty('tabs');
    expect(props).not.toHaveProperty('defaultSelectedTabId');
    expect(props).not.toHaveProperty('onTabChange');
  });

  it('forwards a ref to the flyout element', () => {
    const ref = React.createRef<HTMLElement>();

    renderTemplate(
      <FlyoutTemplate ref={ref} onClose={noop} session="never" data-test-subj="myFlyout">
        <FlyoutTemplate.Body>
          <span>body content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(ref.current).toBe(screen.getByTestId('myFlyout'));
  });

  it('calls a callback ref with the flyout element and clears it on unmount', () => {
    const ref = jest.fn();

    const { unmount } = renderTemplate(
      <FlyoutTemplate ref={ref} onClose={noop} session="never" data-test-subj="myFlyout">
        <FlyoutTemplate.Body>
          <span>body content</span>
        </FlyoutTemplate.Body>
      </FlyoutTemplate>
    );

    expect(ref).toHaveBeenLastCalledWith(screen.getByTestId('myFlyout'));

    unmount();

    expect(ref).toHaveBeenLastCalledWith(null);
  });
});
