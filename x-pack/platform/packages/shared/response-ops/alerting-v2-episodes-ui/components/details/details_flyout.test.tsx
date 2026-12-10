/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { of } from 'rxjs';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import {
  ALERT_EPISODE_ACTION_TYPE,
  ALERT_EPISODE_STATUS,
  type AlertEpisode,
} from '@kbn/alerting-v2-schemas';
import { FlyoutAccordion } from '@kbn/flyout-sections';
import { EDIT_EPISODE_ASSIGNEE_ACTION_ID } from '../../actions/edit_assignee';
import type { EpisodeAction } from '../../actions/types';
import { AlertEpisodeRunbookSection } from './runbook_section';
import { AlertEpisodeMetadataSection } from './metadata_section';
import { useEpisodeDetailsHeaderData } from '../../hooks/use_episode_details_header_data';
import type { RuleState } from '../../types/rule_state';
import { RuleStateStatus } from '../../types/rule_state';
import {
  createMockServices,
  createTestQueryClient,
  createQueryClientWrapper,
} from '../../hooks/test_utils';
import { AlertEpisodeDetailsFlyout } from './details_flyout';

jest.mock('../../hooks/use_episode_details_header_data');

const mockEuiFlyout = jest.fn();

jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual('@elastic/eui');
  const react = jest.requireActual('react');
  return {
    ...actual,
    EuiFlyout: (props: Record<string, unknown>) => {
      mockEuiFlyout(props);
      return react.createElement(actual.EuiFlyout, props);
    },
  };
});

const episodeFlyoutProps = () =>
  mockEuiFlyout.mock.calls
    .filter(([props]) => props['data-test-subj'] === 'alertingV2EpisodeFlyout')
    .at(-1)![0];
jest.mock('../../hooks/use_invalidate_episode_queries', () => ({
  useInvalidateEpisodeQueries: () => jest.fn(),
}));

// Renders children so containment assertions still work, while recording props
// so the border can be asserted without depending on the accordion's own DOM.
jest.mock('@kbn/flyout-sections', () => ({
  FlyoutAccordion: jest.fn(
    ({ children, 'data-test-subj': testSubj }: Record<string, React.ReactNode>) => (
      <div data-test-subj={testSubj as string}>{children}</div>
    )
  ),
}));

jest.mock('./context_section', () => ({
  AlertEpisodeContextSection: () => <div data-test-subj="groupingSectionStub" />,
}));
jest.mock('./trend_chart_section', () => ({
  AlertEpisodeTrendChartSection: () => <div data-test-subj="trendChartSectionStub" />,
}));
jest.mock('./timeline_heatmaps_section', () => ({
  AlertEpisodeTimelineHeatmapsSection: () => <div data-test-subj="timelineHeatmapsSectionStub" />,
}));
jest.mock('./rule_overview_panel_section', () => ({
  AlertEpisodeRuleOverviewPanelSection: () => <div data-test-subj="ruleOverviewPanelSectionStub" />,
}));
jest.mock('./related_section', () => ({
  AlertEpisodesRelatedSection: jest.fn(() => <div data-test-subj="relatedSectionStub" />),
}));
jest.mock('./runbook_section', () => ({
  AlertEpisodeRunbookSection: jest.fn(() => <div data-test-subj="runbookSectionStub" />),
}));
jest.mock('./timeline_section', () => ({
  AlertEpisodeTimelineSection: () => <div data-test-subj="timelineSectionStub" />,
}));
jest.mock('./metadata_section', () => ({
  AlertEpisodeMetadataSection: jest.fn(() => (
    <div data-test-subj="metadataSectionStub">
      <div>
        <input type="search" />
      </div>
      <div>
        <input type="checkbox" role="switch" aria-checked={false} />
      </div>
    </div>
  )),
}));
jest.mock('../assignee_cell', () => ({
  AlertEpisodeAssigneeCell: ({ assigneeUid }: { assigneeUid: string | null | undefined }) => (
    <div data-test-subj="alertingV2EpisodeAssigneeCell">{assigneeUid ?? 'No assignee'}</div>
  ),
}));
jest.mock('../user_profile_display', () => ({
  UserProfileDisplay: ({
    userProfileUid,
    emptyState = '—',
  }: {
    userProfileUid: string | null | undefined;
    emptyState?: React.ReactNode;
  }) => <div data-test-subj="alertingV2UserProfileDisplay">{userProfileUid ?? emptyState}</div>,
}));

const mockUseEpisodeDetailsHeaderData = jest.mocked(useEpisodeDetailsHeaderData);
const mockFlyoutAccordion = jest.mocked(FlyoutAccordion);
const mockRunbookSection = jest.mocked(AlertEpisodeRunbookSection);
const mockMetadataSection = jest.mocked(AlertEpisodeMetadataSection);

const mockHttp = httpServiceMock.createStartContract();
const mockServices = createMockServices({ http: mockHttp });
const Wrapper = createQueryClientWrapper(createTestQueryClient());

// Cast to RuleState — the test only uses rule.metadata.name, so a partial rule object suffices.
const loadedRuleState = {
  status: RuleStateStatus.loaded,
  ruleId: 'rule-1',
  rule: { id: 'rule-1', metadata: { name: 'Rule A' } },
} as unknown as RuleState;

const mockGetRuleDetailsHref = (ruleId: string) => `/host-aware/rules/${ruleId}`;
const mockGetEpisodeDetailsHref = (episodeId: string) => `/host-aware/inbox/${episodeId}`;

const baseHeaderData = {
  isLoading: false,
  ruleState: loadedRuleState,
  episode: undefined,
  status: undefined,
  severity: null,
  episodeAction: undefined,
  groupAction: undefined,
  isActionStateLoaded: true,
  isFlapping: false,
};

const baseProps = {
  episodeId: 'ep-1',
  groupHash: 'gh-1',
  onClose: jest.fn(),
  services: mockServices,
  getRuleDetailsHref: mockGetRuleDetailsHref,
  getEpisodeDetailsHref: mockGetEpisodeDetailsHref,
};

const mockEpisode = { 'episode.id': 'ep-1', group_hash: 'gh-1' } as AlertEpisode;

/** Stands in for the real edit assignee action, which owns its own picker popover. */
const mockRenderInlineControl = jest.fn(() => <div data-test-subj="assigneeInlineControlStub" />);
const mockEditAssigneeAction = {
  id: EDIT_EPISODE_ASSIGNEE_ACTION_ID,
  order: 50,
  displayName: 'Edit assignee',
  iconType: 'user',
  isCompatible: () => true,
  execute: jest.fn(),
  renderInlineControl: mockRenderInlineControl,
} as unknown as EpisodeAction;

describe('AlertEpisodeDetailsFlyout', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseEpisodeDetailsHeaderData.mockReturnValue(baseHeaderData);
  });

  it('renders the flyout with the overview tab content by default', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(screen.getByTestId('alertingV2EpisodeFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('groupingSectionStub')).toBeInTheDocument();
    expect(screen.getByTestId('timelineHeatmapsSectionStub')).toBeInTheDocument();
    // EUI hardcodes data-test-subj="euiFlyoutCloseButton" on the close button and ignores
    // closeButtonProps['data-test-subj'], so we assert the EUI default here.
    expect(screen.getByTestId('euiFlyoutCloseButton')).toBeInTheDocument();
  });

  it('opens standalone in the shared alert details frame without pagination', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(episodeFlyoutProps().flyoutMenuProps).toEqual({
      title: 'Alert details',
      pagination: undefined,
    });
  });

  it('exposes view details behind the footer take action menu', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(screen.queryByTestId('alertingV2EpisodeTakeAction-viewDetails')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('alertingV2EpisodeFlyoutTakeActionButton'));

    expect(screen.getByTestId('alertingV2EpisodeTakeAction-viewDetails')).toHaveAttribute(
      'href',
      '/host-aware/inbox/ep-1'
    );
  });

  describe('add to chat', () => {
    const createAgentBuilder = (activeConversation: { id?: string } | null) =>
      ({
        openChat: jest.fn(),
        addAttachment: jest.fn(),
        events: { ui: { activeConversation$: of(activeConversation) } },
      }) as unknown as NonNullable<typeof mockServices.agentBuilder>;

    it('does not offer add to chat when Agent Builder is not provided', () => {
      mockUseEpisodeDetailsHeaderData.mockReturnValue({ ...baseHeaderData, episode: mockEpisode });

      render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

      expect(
        screen.queryByTestId('alertingV2EpisodeFlyoutAddToChatButton')
      ).not.toBeInTheDocument();
    });

    it('does not offer add to chat until the episode is loaded', () => {
      const agentBuilder = createAgentBuilder(null);

      render(
        <AlertEpisodeDetailsFlyout {...baseProps} services={{ ...mockServices, agentBuilder }} />,
        { wrapper: Wrapper }
      );

      expect(
        screen.queryByTestId('alertingV2EpisodeFlyoutAddToChatButton')
      ).not.toBeInTheDocument();
    });

    it('opens a new conversation with the alert when the chat is not bound', () => {
      mockUseEpisodeDetailsHeaderData.mockReturnValue({ ...baseHeaderData, episode: mockEpisode });
      const agentBuilder = createAgentBuilder(null);

      render(
        <AlertEpisodeDetailsFlyout {...baseProps} services={{ ...mockServices, agentBuilder }} />,
        { wrapper: Wrapper }
      );
      fireEvent.click(screen.getByTestId('alertingV2EpisodeFlyoutAddToChatButton'));

      expect(agentBuilder.addAttachment).not.toHaveBeenCalled();
      expect(agentBuilder.openChat).toHaveBeenCalledWith(
        expect.objectContaining({
          newConversation: true,
          attachments: [expect.objectContaining({ id: 'alert:ep-1', origin: 'ep-1' })],
        })
      );
    });

    it('attaches the alert to the bound conversation when the chat is open', () => {
      mockUseEpisodeDetailsHeaderData.mockReturnValue({ ...baseHeaderData, episode: mockEpisode });
      const agentBuilder = createAgentBuilder({ id: 'conversation-1' });

      render(
        <AlertEpisodeDetailsFlyout {...baseProps} services={{ ...mockServices, agentBuilder }} />,
        { wrapper: Wrapper }
      );
      fireEvent.click(screen.getByTestId('alertingV2EpisodeFlyoutAddToChatButton'));

      expect(agentBuilder.openChat).not.toHaveBeenCalled();
      expect(agentBuilder.addAttachment).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'alert:ep-1', origin: 'ep-1' })
      );
    });
  });

  it('hosts an action that renders its own menu entry and lets it close the menu', () => {
    mockUseEpisodeDetailsHeaderData.mockReturnValue({ ...baseHeaderData, episode: mockEpisode });
    const renderMenuItem = jest.fn(({ closeMenu }) => (
      <button type="button" data-test-subj="ownMenuEntry" onClick={closeMenu}>
        {'Own entry'}
      </button>
    ));
    const ownEntryAction = { ...mockEditAssigneeAction, renderMenuItem } as EpisodeAction;

    render(<AlertEpisodeDetailsFlyout {...baseProps} actions={[ownEntryAction]} />, {
      wrapper: Wrapper,
    });
    const trigger = screen.getByTestId('alertingV2EpisodeFlyoutTakeActionButton');
    fireEvent.click(trigger);

    // The template flips the trigger chevron with its open state.
    expect(trigger.querySelector('[data-euiicon-type="chevronSingleUp"]')).toBeInTheDocument();
    expect(renderMenuItem).toHaveBeenCalledWith(
      expect.objectContaining({
        episodes: [mockEpisode],
        surface: 'details_flyout',
        closeMenu: expect.any(Function),
      })
    );

    fireEvent.click(screen.getByTestId('ownMenuEntry'));

    expect(trigger.querySelector('[data-euiicon-type="chevronSingleDown"]')).toBeInTheDocument();
    expect(ownEntryAction.execute).not.toHaveBeenCalled();
  });

  it('switches to the timeline tab', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });
    fireEvent.click(screen.getByTestId('alertingV2EpisodeFlyoutTabTimeline'));
    expect(screen.getByTestId('timelineSectionStub')).toBeInTheDocument();
  });

  it('switches to the metadata tab', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });
    const dataContainerTab = screen.getByTestId('alertingV2EpisodeFlyoutTabMetadata');
    expect(dataContainerTab).toHaveTextContent('Data container');
    fireEvent.click(dataContainerTab);
    expect(screen.getByTestId('metadataSectionStub')).toBeInTheDocument();
  });

  it('activates the document viewer flex layout and requests padded controls', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });
    fireEvent.click(screen.getByTestId('alertingV2EpisodeFlyoutTabMetadata'));

    expect(mockMetadataSection).toHaveBeenCalledWith(
      expect.objectContaining({
        decreaseAvailableHeightBy: Number.MAX_SAFE_INTEGER,
        controlsPaddingSize: 'm',
      }),
      expect.anything()
    );
  });

  it('shows the metadata tab when the rule is not found', () => {
    mockUseEpisodeDetailsHeaderData.mockReturnValue({
      ...baseHeaderData,
      ruleState: { status: RuleStateStatus.not_found, ruleId: 'rule-1' },
    });

    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });
    fireEvent.click(screen.getByTestId('alertingV2EpisodeFlyoutTabMetadata'));

    expect(screen.getByTestId('metadataSectionStub')).toBeInTheDocument();
  });

  describe('while the alert loads', () => {
    beforeEach(() => {
      mockUseEpisodeDetailsHeaderData.mockReturnValue({
        ...baseHeaderData,
        isLoading: true,
        ruleState: { status: RuleStateStatus.idle },
        isActionStateLoaded: false,
      });
    });

    it('holds the title, status and header values with skeletons', () => {
      render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

      expect(screen.getByTestId('alertDetailsTitleSkeleton')).toBeInTheDocument();
      // Description, status badge, severity, assignee and duration.
      expect(screen.getAllByTestId('alertDetailsValueSkeleton')).toHaveLength(5);
    });

    it('names each header value skeleton, so none announces as an empty "Loading"', () => {
      render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

      [
        'Loading triggered time',
        'Loading status',
        'Loading Severity',
        'Loading Assignee',
        'Loading Duration',
      ].forEach((name) => {
        expect(screen.getByRole('progressbar', { name })).toBeInTheDocument();
      });
    });

    it('keeps the metadata tab and shows a skeleton until the alert loads', () => {
      render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

      fireEvent.click(screen.getByTestId('alertingV2EpisodeFlyoutTabMetadata'));

      expect(screen.getByRole('progressbar', { name: 'Loading data container' })).toHaveAttribute(
        'data-test-subj',
        'alertingV2EpisodeFlyoutMetadataSkeleton'
      );
      expect(screen.queryByTestId('metadataSectionStub')).not.toBeInTheDocument();
    });
  });

  it('does not render a close button in the footer', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });
    expect(screen.queryByTestId('alertingV2EpisodeFlyoutCloseButton')).not.toBeInTheDocument();
  });

  it('calls onClose when the header close icon is clicked', () => {
    const onClose = jest.fn();
    render(<AlertEpisodeDetailsFlyout {...baseProps} onClose={onClose} />, { wrapper: Wrapper });
    fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));
    expect(onClose).toHaveBeenCalled();
  });

  it('shows all three Overview accordions', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(screen.getByTestId('alertingV2EpisodeFlyoutAccordionAbout')).toBeInTheDocument();
    expect(screen.getByTestId('alertingV2EpisodeFlyoutAccordionInvestigation')).toBeInTheDocument();
    expect(screen.getByTestId('alertingV2EpisodeFlyoutAccordionRule')).toBeInTheDocument();
  });

  it('holds the grouping, trend and timeline panels in the About accordion, in order', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    const about = screen.getByTestId('alertingV2EpisodeFlyoutAccordionAbout');
    expect(about).toContainElement(screen.getByTestId('groupingSectionStub'));
    expect(about).toContainElement(screen.getByTestId('trendChartSectionStub'));
    expect(about).toContainElement(screen.getByTestId('timelineHeatmapsSectionStub'));

    // Grouping, then trend, then the timelines.
    const grouping = screen.getByTestId('groupingSectionStub');
    const trend = screen.getByTestId('trendChartSectionStub');
    const timelines = screen.getByTestId('timelineHeatmapsSectionStub');
    expect(grouping.compareDocumentPosition(trend)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(trend.compareDocumentPosition(timelines)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // The overview list moved out to the header info blocks.
    expect(screen.queryByTestId('alertingV2EpisodeOverviewListSection')).not.toBeInTheDocument();
  });

  // The panels inside each accordion carry the border, so no accordion may add one
  // on top. Asserted on the prop rather than the DOM, since the accordions legitimately
  // contain panels of their own.
  it('turns off the border on every accordion', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    const rendered = mockFlyoutAccordion.mock.calls.map(([props]) => props);
    const borderedTitles = rendered
      .filter(({ hasBorder }) => hasBorder !== false)
      .map(({ title }) => title);

    // Counted as distinct titles, since re-renders repeat the same accordions.
    expect(new Set(rendered.map(({ title }) => title)).size).toBe(3);
    expect(borderedTitles).toEqual([]);
  });

  it('asks the runbook section for a titled, compressed preview with a full-guide link', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(mockRunbookSection).toHaveBeenCalledWith(
      expect.objectContaining({
        compressed: true,
        showTitle: true,
        onShowFullGuide: expect.any(Function),
      }),
      expect.anything()
    );
  });

  it('opens the full runbook in its own flyout from the full-guide link', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(screen.queryByTestId('alertingV2EpisodeRunbookFlyout')).not.toBeInTheDocument();

    const { onShowFullGuide } = mockRunbookSection.mock.calls.at(-1)![0];
    act(() => onShowFullGuide!());

    expect(screen.getByTestId('alertingV2EpisodeRunbookFlyout')).toBeInTheDocument();
  });

  it('closes only the runbook flyout, leaving the host to react to its own close', () => {
    const onClose = jest.fn();
    render(<AlertEpisodeDetailsFlyout {...baseProps} onClose={onClose} />, { wrapper: Wrapper });

    const { onShowFullGuide } = mockRunbookSection.mock.calls.at(-1)![0];
    act(() => onShowFullGuide!());

    fireEvent.click(
      within(screen.getByTestId('alertingV2EpisodeRunbookFlyout')).getByTestId(
        'euiFlyoutCloseButton'
      )
    );

    expect(screen.queryByTestId('alertingV2EpisodeRunbookFlyout')).not.toBeInTheDocument();
    // The runbook flyout does not close the host itself. In the real flyout manager the
    // episode flyout gets its own close with a cascade reason, which the Jest stub of
    // EuiFlyout cannot reproduce since it drops `session` entirely.
    expect(onClose).not.toHaveBeenCalled();
  });

  it('opens the runbook in the episode flyout history group, so it has a Back button', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    const { onShowFullGuide } = mockRunbookSection.mock.calls.at(-1)![0];
    act(() => onShowFullGuide!());

    const runbookFlyoutProps = mockEuiFlyout.mock.calls
      .filter(([props]) => props['data-test-subj'] === 'alertingV2EpisodeRunbookFlyout')
      .at(-1)![0];
    expect(runbookFlyoutProps).toMatchObject({ session: 'start' });
    expect(runbookFlyoutProps.historyKey).toBe(episodeFlyoutProps().historyKey);
  });

  it('keeps the runbook open when switching tabs in the episode flyout', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    const { onShowFullGuide } = mockRunbookSection.mock.calls.at(-1)![0];
    act(() => onShowFullGuide!());
    fireEvent.click(screen.getByTestId('alertingV2EpisodeFlyoutTabTimeline'));

    expect(screen.getByTestId('alertingV2EpisodeRunbookFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('alertingV2EpisodeFlyout')).toBeInTheDocument();
  });

  it('keeps the episode flyout mounted underneath the runbook flyout', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    const { onShowFullGuide } = mockRunbookSection.mock.calls.at(-1)![0];
    act(() => onShowFullGuide!());

    // Closing the runbook has to land on the episode flyout, so it must not unmount.
    expect(screen.getByTestId('alertingV2EpisodeFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('alertingV2EpisodeRunbookFlyout')).toBeInTheDocument();
  });

  it('renders Related and Runbook inside the Investigation accordion', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(screen.getByTestId('relatedSectionStub')).toBeInTheDocument();
    expect(screen.getByTestId('runbookSectionStub')).toBeInTheDocument();
  });

  it('renders Related for an episode from an external source that has no rule', () => {
    mockUseEpisodeDetailsHeaderData.mockReturnValue({
      ...baseHeaderData,
      ruleState: { status: RuleStateStatus.idle },
      episode: { ...mockEpisode, source: 'zabbix' } as AlertEpisode,
    });

    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(screen.getByTestId('relatedSectionStub')).toBeInTheDocument();
    expect(screen.queryByTestId('runbookSectionStub')).not.toBeInTheDocument();
  });

  it('hides the Investigation accordion for an episode with neither a rule nor an external source', () => {
    mockUseEpisodeDetailsHeaderData.mockReturnValue({
      ...baseHeaderData,
      ruleState: { status: RuleStateStatus.idle },
      episode: mockEpisode,
    });

    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(
      screen.queryByTestId('alertingV2EpisodeFlyoutAccordionInvestigation')
    ).not.toBeInTheDocument();
  });

  it('renders the severity header value as a soft badge with its label', () => {
    mockUseEpisodeDetailsHeaderData.mockReturnValue({ ...baseHeaderData, severity: 'high' });

    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    const severity = screen.getByTestId('alertingV2EpisodeFlyoutSeverity');
    expect(screen.getByTestId('alertingV2EpisodeSeverityBadge-high')).toBeInTheDocument();
    expect(severity).toHaveTextContent('High');
  });

  it('omits the severity header value when severity is unsupported', () => {
    mockUseEpisodeDetailsHeaderData.mockReturnValue({ ...baseHeaderData, severity: 'P2' });

    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(screen.queryByTestId('alertingV2EpisodeFlyoutSeverity')).not.toBeInTheDocument();
  });

  it('links to an absolute HTTP(S) data.source_alert_url from an info block', () => {
    mockUseEpisodeDetailsHeaderData.mockReturnValue({
      ...baseHeaderData,
      episode: {
        ...mockEpisode,
        episode_data: JSON.stringify({ source_alert_url: 'https://monitoring.example/alerts/1' }),
      } as AlertEpisode,
    });

    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(screen.getByText('Alert URL')).toBeInTheDocument();
    expect(screen.getByTestId('alertingV2EpisodeFlyoutAlertUrl')).toHaveAttribute(
      'href',
      'https://monitoring.example/alerts/1'
    );
  });

  it('shows the alerting system as the Source for native Universal alerts', () => {
    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(screen.getByTestId('alertingV2EpisodeFlyoutSourceBadge')).toHaveTextContent('Universal');
  });

  it('shows the connector as the Source for alerts ingested from an external system', () => {
    mockUseEpisodeDetailsHeaderData.mockReturnValue({
      ...baseHeaderData,
      episode: { ...mockEpisode, source: 'zabbix' } as AlertEpisode,
    });

    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(screen.getByTestId('alertingV2EpisodeFlyoutSourceBadge')).toHaveTextContent('zabbix');
  });

  it.each([
    ['java', 'script:alert(document.domain)'].join(''),
    'data:text/html,<script>alert(1)</script>',
  ])('does not link to an unsafe source URL: %s', (alertUrl) => {
    mockUseEpisodeDetailsHeaderData.mockReturnValue({
      ...baseHeaderData,
      episode: {
        ...mockEpisode,
        episode_data: JSON.stringify({ source_alert_url: alertUrl }),
      } as AlertEpisode,
    });

    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(screen.queryByTestId('alertingV2EpisodeFlyoutAlertUrl')).not.toBeInTheDocument();
  });

  it('shows the tags of the alert as header badges', () => {
    mockUseEpisodeDetailsHeaderData.mockReturnValue({
      ...baseHeaderData,
      episodeAction: {
        episodeId: 'ep-1',
        ruleId: 'rule-1',
        groupHash: 'gh-1',
        lastAckAction: null,
        lastAssigneeUid: null,
        lastAckActor: null,
        lastDeactivateAction: null,
        lastDeactivateActor: null,
        tags: ['tag-a', 'tag-b'],
      },
    });

    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(screen.getByText('tag-a')).toBeInTheDocument();
    expect(screen.getByText('tag-b')).toBeInTheDocument();
  });

  it('shows who acknowledged the episode in an info block', () => {
    mockUseEpisodeDetailsHeaderData.mockReturnValue({
      ...baseHeaderData,
      episodeAction: {
        episodeId: 'ep-1',
        ruleId: 'rule-1',
        groupHash: 'gh-1',
        lastAckAction: ALERT_EPISODE_ACTION_TYPE.ACK,
        lastAssigneeUid: null,
        lastAckActor: 'user-acker',
        lastDeactivateAction: null,
        lastDeactivateActor: null,
      },
    });

    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(screen.getByText('Acknowledged by')).toBeInTheDocument();
    expect(screen.queryByText('Resolved by')).not.toBeInTheDocument();
    expect(screen.getByText('user-acker')).toBeInTheDocument();
  });

  it('shows who resolved the episode in an info block', () => {
    mockUseEpisodeDetailsHeaderData.mockReturnValue({
      ...baseHeaderData,
      status: ALERT_EPISODE_STATUS.INACTIVE,
      episodeAction: {
        episodeId: 'ep-1',
        ruleId: 'rule-1',
        groupHash: 'gh-1',
        lastAckAction: null,
        lastAssigneeUid: null,
        lastAckActor: null,
        lastDeactivateAction: ALERT_EPISODE_ACTION_TYPE.DEACTIVATE,
        lastDeactivateActor: 'user-resolver',
      },
      groupAction: {
        groupHash: 'gh-1',
        ruleId: 'rule-1',
        lastDeactivateAction: ALERT_EPISODE_ACTION_TYPE.DEACTIVATE,
        lastDeactivateActor: null,
        lastSnoozeAction: null,
        snoozedUntil: null,
        lastSnoozeActor: null,
      },
    });

    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(screen.getByText('Resolved by')).toBeInTheDocument();
    expect(screen.queryByText('Acknowledged by')).not.toBeInTheDocument();
    expect(screen.getByText('user-resolver')).toBeInTheDocument();
  });

  it('does not show the resolved-by info block when the latest episode action reopened it', () => {
    mockUseEpisodeDetailsHeaderData.mockReturnValue({
      ...baseHeaderData,
      status: ALERT_EPISODE_STATUS.INACTIVE,
      episodeAction: {
        episodeId: 'ep-1',
        ruleId: 'rule-1',
        groupHash: 'gh-1',
        lastAckAction: null,
        lastAssigneeUid: null,
        lastAckActor: null,
        lastDeactivateAction: ALERT_EPISODE_ACTION_TYPE.ACTIVATE,
        lastDeactivateActor: 'previous-resolver',
      },
      groupAction: undefined,
    });

    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(screen.queryByText('Resolved by')).not.toBeInTheDocument();
  });

  it('shows who snoozed the episode in an info block', () => {
    mockUseEpisodeDetailsHeaderData.mockReturnValue({
      ...baseHeaderData,
      episode: mockEpisode,
      groupAction: {
        groupHash: 'gh-1',
        ruleId: 'rule-1',
        lastDeactivateAction: null,
        lastDeactivateActor: null,
        lastSnoozeAction: ALERT_EPISODE_ACTION_TYPE.SNOOZE,
        lastSnoozeActor: 'user-snoozer',
        snoozedUntil: '2030-01-01T00:00:00.000Z',
      },
    });

    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

    expect(screen.getByText('Snoozed by')).toBeInTheDocument();
    expect(screen.getByText('user-snoozer')).toBeInTheDocument();
  });

  describe('while the action state loads', () => {
    const mockAckAction = {
      id: 'ACK',
      order: 10,
      displayName: 'Acknowledge',
      iconType: 'check',
      isCompatible: () => true,
      execute: jest.fn(),
    } as unknown as EpisodeAction;

    it('holds back the take action items until the action state loads', () => {
      mockUseEpisodeDetailsHeaderData.mockReturnValue({
        ...baseHeaderData,
        episode: mockEpisode,
        isActionStateLoaded: false,
      });

      const { rerender } = render(
        <AlertEpisodeDetailsFlyout {...baseProps} actions={[mockAckAction]} />,
        { wrapper: Wrapper }
      );
      fireEvent.click(screen.getByTestId('alertingV2EpisodeFlyoutTakeActionButton'));

      expect(screen.queryByTestId('alertingV2EpisodeTakeAction-ACK')).not.toBeInTheDocument();
      expect(screen.getByTestId('alertingV2EpisodeTakeAction-viewDetails')).toBeInTheDocument();

      mockUseEpisodeDetailsHeaderData.mockReturnValue({ ...baseHeaderData, episode: mockEpisode });
      rerender(<AlertEpisodeDetailsFlyout {...baseProps} actions={[mockAckAction]} />);

      expect(screen.getByTestId('alertingV2EpisodeTakeAction-ACK')).toBeInTheDocument();
    });

    it('shows the plain assignee until the action state loads', () => {
      mockUseEpisodeDetailsHeaderData.mockReturnValue({
        ...baseHeaderData,
        episode: mockEpisode,
        isActionStateLoaded: false,
      });

      render(<AlertEpisodeDetailsFlyout {...baseProps} actions={[mockEditAssigneeAction]} />, {
        wrapper: Wrapper,
      });

      expect(screen.queryByTestId('assigneeInlineControlStub')).not.toBeInTheDocument();
      expect(mockRenderInlineControl).not.toHaveBeenCalled();
    });
  });

  describe('assignee header value', () => {
    it('falls back to the assignee cell when the action is incompatible', () => {
      mockUseEpisodeDetailsHeaderData.mockReturnValue({
        ...baseHeaderData,
        episode: { ...mockEpisode, last_assignee_uid: null } as AlertEpisode,
      });
      const incompatibleAction = {
        ...mockEditAssigneeAction,
        isCompatible: () => false,
      } as EpisodeAction;

      render(<AlertEpisodeDetailsFlyout {...baseProps} actions={[incompatibleAction]} />, {
        wrapper: Wrapper,
      });

      expect(screen.queryByTestId('assigneeInlineControlStub')).not.toBeInTheDocument();
      expect(mockRenderInlineControl).not.toHaveBeenCalled();
    });

    it('renders the assignee control when the episode has no assignee', () => {
      mockUseEpisodeDetailsHeaderData.mockReturnValue({
        ...baseHeaderData,
        episode: { ...mockEpisode, last_assignee_uid: null } as AlertEpisode,
      });

      render(<AlertEpisodeDetailsFlyout {...baseProps} actions={[mockEditAssigneeAction]} />, {
        wrapper: Wrapper,
      });

      expect(screen.getByTestId('assigneeInlineControlStub')).toBeInTheDocument();
      expect(screen.queryByTestId('alertingV2EpisodeAssigneeCell')).not.toBeInTheDocument();
    });

    it('keeps hosting the control once assigned, so the assignee can be changed in place', () => {
      mockUseEpisodeDetailsHeaderData.mockReturnValue({
        ...baseHeaderData,
        episode: { ...mockEpisode, last_assignee_uid: 'user-1' } as AlertEpisode,
      });

      render(<AlertEpisodeDetailsFlyout {...baseProps} actions={[mockEditAssigneeAction]} />, {
        wrapper: Wrapper,
      });

      expect(screen.getByTestId('assigneeInlineControlStub')).toBeInTheDocument();
      expect(mockRenderInlineControl).toHaveBeenCalledWith(
        expect.objectContaining({
          episodes: [expect.objectContaining({ last_assignee_uid: 'user-1' })],
        })
      );
    });

    it('passes the episode and a refresh callback to the inline control', () => {
      mockUseEpisodeDetailsHeaderData.mockReturnValue({
        ...baseHeaderData,
        episode: { ...mockEpisode, last_assignee_uid: null } as AlertEpisode,
      });

      render(<AlertEpisodeDetailsFlyout {...baseProps} actions={[mockEditAssigneeAction]} />, {
        wrapper: Wrapper,
      });

      expect(mockRenderInlineControl).toHaveBeenCalledWith(
        expect.objectContaining({
          episodes: [expect.objectContaining({ 'episode.id': 'ep-1' })],
          onSuccess: expect.any(Function),
          isDisabled: false,
        })
      );
    });

    it('falls back to the assignee cell when the action is not supplied', () => {
      mockUseEpisodeDetailsHeaderData.mockReturnValue({
        ...baseHeaderData,
        episode: { ...mockEpisode, last_assignee_uid: null } as AlertEpisode,
      });

      render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });

      expect(screen.queryByTestId('assigneeInlineControlStub')).not.toBeInTheDocument();
    });
  });

  it('opens the flapping explanation from the header badge', async () => {
    const user = userEvent.setup();
    mockUseEpisodeDetailsHeaderData.mockReturnValue({ ...baseHeaderData, isFlapping: true });

    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });
    await user.click(screen.getByTestId('alertingV2EpisodeFlyoutFlappingBadgeTrigger'));

    expect(await screen.findByTestId('alertEpisodeFlappingPopover')).toBeInTheDocument();
  });

  it('shows the snooze expiry from the header badge', async () => {
    const user = userEvent.setup();
    mockUseEpisodeDetailsHeaderData.mockReturnValue({
      ...baseHeaderData,
      episode: mockEpisode,
      groupAction: {
        groupHash: 'group-1',
        ruleId: 'rule-1',
        lastDeactivateAction: null,
        lastSnoozeAction: ALERT_EPISODE_ACTION_TYPE.SNOOZE,
        snoozedUntil: '2035-06-15T14:30:00.000Z',
        lastSnoozeActor: null,
        lastDeactivateActor: null,
      },
    });

    render(<AlertEpisodeDetailsFlyout {...baseProps} />, { wrapper: Wrapper });
    await user.hover(screen.getByTestId('alertingV2EpisodeFlyoutSnoozedBadgeTrigger'));

    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent(/snoozed until/i);
    expect(tooltip).toHaveTextContent(/2035/);
  });
});
