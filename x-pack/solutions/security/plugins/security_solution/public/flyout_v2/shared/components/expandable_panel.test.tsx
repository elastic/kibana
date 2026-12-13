/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { EuiThemeProvider as ThemeProvider } from '@elastic/eui';
import userEvent from '@testing-library/user-event';
import {
  EXPANDABLE_PANEL_CONTENT_TEST_ID,
  EXPANDABLE_PANEL_HEADER_LEFT_SECTION_TEST_ID,
  EXPANDABLE_PANEL_HEADER_RIGHT_SECTION_TEST_ID,
  EXPANDABLE_PANEL_HEADER_TITLE_ICON_TEST_ID,
  EXPANDABLE_PANEL_HEADER_TITLE_TEXT_TEST_ID,
  EXPANDABLE_PANEL_TOGGLE_ICON_TEST_ID,
} from './test_ids';
import { ExpandablePanel } from './expandable_panel';

const TEST_ID = 'test-id';
const defaultProps = {
  header: {
    title: 'test title',
    iconType: 'storage',
  },
  'data-test-subj': TEST_ID,
};
const children = <p>{'test content'}</p>;

describe('<ExpandablePanel />', () => {
  describe('panel is not expandable by default', () => {
    it('should render non-expandable panel by default', () => {
      const { getByTestId, queryByTestId } = render(
        <ThemeProvider>
          <ExpandablePanel {...defaultProps}>{children}</ExpandablePanel>
        </ThemeProvider>
      );
      expect(getByTestId(EXPANDABLE_PANEL_HEADER_TITLE_ICON_TEST_ID(TEST_ID))).toBeInTheDocument();
      expect(getByTestId(EXPANDABLE_PANEL_CONTENT_TEST_ID(TEST_ID))).toHaveTextContent(
        'test content'
      );
      expect(queryByTestId(EXPANDABLE_PANEL_TOGGLE_ICON_TEST_ID(TEST_ID))).not.toBeInTheDocument();
    });

    it('should not render if iconType is not available', () => {
      const props = {
        ...defaultProps,
        header: {
          ...defaultProps.header,
          iconType: undefined,
          headerContent: <>{'test header content'}</>,
        },
      };
      const { getByTestId, queryByTestId } = render(
        <ThemeProvider>
          <ExpandablePanel {...props}>{children}</ExpandablePanel>
        </ThemeProvider>
      );

      expect(getByTestId(EXPANDABLE_PANEL_CONTENT_TEST_ID(TEST_ID))).toHaveTextContent(
        'test content'
      );
      expect(
        queryByTestId(EXPANDABLE_PANEL_HEADER_TITLE_ICON_TEST_ID(TEST_ID))
      ).not.toBeInTheDocument();
      expect(queryByTestId(EXPANDABLE_PANEL_TOGGLE_ICON_TEST_ID(TEST_ID))).not.toBeInTheDocument();
    });

    it('should only render left section of panel header when headerContent is not passed', () => {
      const { getByTestId, queryByTestId } = render(
        <ThemeProvider>
          <ExpandablePanel {...defaultProps}>{children}</ExpandablePanel>
        </ThemeProvider>
      );
      expect(getByTestId(EXPANDABLE_PANEL_HEADER_LEFT_SECTION_TEST_ID(TEST_ID))).toHaveTextContent(
        'test title'
      );
      expect(
        queryByTestId(EXPANDABLE_PANEL_HEADER_RIGHT_SECTION_TEST_ID(TEST_ID))
      ).not.toBeInTheDocument();
    });

    it('should render the plain variant without a title, keeping the header content and link', async () => {
      const callback = jest.fn();
      const props = {
        ...defaultProps,
        variant: 'plain' as const,
        header: {
          ...defaultProps.header,
          headerContent: <span>{'badge'}</span>,
          link: { callback, tooltip: 'test tooltip' },
        },
      };
      const { getByTestId, getByRole, queryByTestId } = render(
        <ThemeProvider>
          <ExpandablePanel {...props}>{children}</ExpandablePanel>
        </ThemeProvider>
      );

      expect(queryByTestId(EXPANDABLE_PANEL_HEADER_TITLE_TEXT_TEST_ID(TEST_ID))).toBeNull();
      expect(getByTestId(EXPANDABLE_PANEL_HEADER_RIGHT_SECTION_TEST_ID(TEST_ID))).toHaveTextContent(
        'badge'
      );
      expect(getByTestId(EXPANDABLE_PANEL_CONTENT_TEST_ID(TEST_ID))).toBeInTheDocument();

      await userEvent.click(getByRole('button', { name: 'test tooltip' }));
      expect(callback).toHaveBeenCalledTimes(1);
    });

    it('should render a link on the right and invoke its callback when a link is provided', async () => {
      const callback = jest.fn();
      const props = {
        ...defaultProps,
        header: { ...defaultProps.header, link: { callback, tooltip: 'test tooltip' } },
      };
      const { getByRole } = render(
        <ThemeProvider>
          <ExpandablePanel {...props}>{children}</ExpandablePanel>
        </ThemeProvider>
      );

      await userEvent.click(getByRole('button', { name: 'test tooltip' }));

      expect(callback).toHaveBeenCalledTimes(1);
    });

    it('should render header properly when headerContent is available', () => {
      const props = {
        ...defaultProps,
        header: { ...defaultProps.header, headerContent: <>{'test header content'}</> },
      };
      const { getByTestId } = render(
        <ThemeProvider>
          <ExpandablePanel {...props}>{children}</ExpandablePanel>
        </ThemeProvider>
      );
      expect(
        getByTestId(EXPANDABLE_PANEL_HEADER_LEFT_SECTION_TEST_ID(TEST_ID))
      ).toBeInTheDocument();
      expect(
        getByTestId(EXPANDABLE_PANEL_HEADER_RIGHT_SECTION_TEST_ID(TEST_ID))
      ).toBeInTheDocument();
      expect(getByTestId(EXPANDABLE_PANEL_HEADER_RIGHT_SECTION_TEST_ID(TEST_ID))).toHaveTextContent(
        'test header content'
      );
    });

    it('should not render content when content is null', () => {
      const { queryByTestId } = render(
        <ThemeProvider>
          <ExpandablePanel {...defaultProps} />
        </ThemeProvider>
      );

      expect(queryByTestId(EXPANDABLE_PANEL_CONTENT_TEST_ID(TEST_ID))).not.toBeInTheDocument();
      expect(queryByTestId(EXPANDABLE_PANEL_TOGGLE_ICON_TEST_ID(TEST_ID))).not.toBeInTheDocument();
    });
  });

  describe('panel is expandable', () => {
    const expandableDefaultProps = {
      ...defaultProps,
      expand: { expandable: true },
    };

    it('should render panel with toggle and collapsed by default', () => {
      const { getByTestId, queryByTestId } = render(
        <ThemeProvider>
          <ExpandablePanel {...expandableDefaultProps}>{children}</ExpandablePanel>
        </ThemeProvider>
      );
      expect(getByTestId(EXPANDABLE_PANEL_HEADER_LEFT_SECTION_TEST_ID(TEST_ID))).toHaveTextContent(
        'test title'
      );
      expect(queryByTestId(EXPANDABLE_PANEL_CONTENT_TEST_ID(TEST_ID))).not.toBeInTheDocument();
    });

    it('click toggle button should expand the panel', async () => {
      const { getByTestId } = render(
        <ThemeProvider>
          <ExpandablePanel {...expandableDefaultProps}>{children}</ExpandablePanel>
        </ThemeProvider>
      );

      const toggle = getByTestId(EXPANDABLE_PANEL_TOGGLE_ICON_TEST_ID(TEST_ID));
      expect(toggle.firstChild).toHaveAttribute('data-euiicon-type', 'chevronSingleRight');
      await userEvent.click(toggle);

      expect(getByTestId(EXPANDABLE_PANEL_CONTENT_TEST_ID(TEST_ID))).toHaveTextContent(
        'test content'
      );
      expect(toggle.firstChild).toHaveAttribute('data-euiicon-type', 'chevronSingleDown');
    });

    it('should not render toggle or content when content is null', () => {
      const { queryByTestId } = render(
        <ThemeProvider>
          <ExpandablePanel {...expandableDefaultProps} />
        </ThemeProvider>
      );
      expect(queryByTestId(EXPANDABLE_PANEL_TOGGLE_ICON_TEST_ID(TEST_ID))).not.toBeInTheDocument();
      expect(queryByTestId(EXPANDABLE_PANEL_CONTENT_TEST_ID(TEST_ID))).not.toBeInTheDocument();
    });
  });

  describe('panel is expandable and expanded', () => {
    const expandedDefaultProps = {
      ...defaultProps,
      expand: { expandable: true, expandedOnFirstRender: true },
    };

    it('should render header and content', () => {
      const { getByTestId } = render(
        <ThemeProvider>
          <ExpandablePanel {...expandedDefaultProps}>{children}</ExpandablePanel>
        </ThemeProvider>
      );
      expect(getByTestId(EXPANDABLE_PANEL_HEADER_LEFT_SECTION_TEST_ID(TEST_ID))).toHaveTextContent(
        'test title'
      );
      expect(getByTestId(EXPANDABLE_PANEL_CONTENT_TEST_ID(TEST_ID))).toHaveTextContent(
        'test content'
      );
      expect(getByTestId(EXPANDABLE_PANEL_TOGGLE_ICON_TEST_ID(TEST_ID))).toBeInTheDocument();
    });

    it('click toggle button should collapse the panel', async () => {
      const { getByTestId, queryByTestId } = render(
        <ThemeProvider>
          <ExpandablePanel {...expandedDefaultProps}>{children}</ExpandablePanel>
        </ThemeProvider>
      );

      const toggle = getByTestId(EXPANDABLE_PANEL_TOGGLE_ICON_TEST_ID(TEST_ID));
      expect(toggle.firstChild).toHaveAttribute('data-euiicon-type', 'chevronSingleDown');
      expect(getByTestId(EXPANDABLE_PANEL_CONTENT_TEST_ID(TEST_ID))).toBeInTheDocument();

      await userEvent.click(toggle);
      expect(toggle.firstChild).toHaveAttribute('data-euiicon-type', 'chevronSingleRight');
      expect(queryByTestId(EXPANDABLE_PANEL_CONTENT_TEST_ID(TEST_ID))).not.toBeInTheDocument();
    });

    it('should not render content when content is null', () => {
      const { queryByTestId } = render(
        <ThemeProvider>
          <ExpandablePanel {...expandedDefaultProps} />
        </ThemeProvider>
      );
      expect(queryByTestId(EXPANDABLE_PANEL_TOGGLE_ICON_TEST_ID(TEST_ID))).not.toBeInTheDocument();
      expect(queryByTestId(EXPANDABLE_PANEL_CONTENT_TEST_ID(TEST_ID))).not.toBeInTheDocument();
    });
  });
});
