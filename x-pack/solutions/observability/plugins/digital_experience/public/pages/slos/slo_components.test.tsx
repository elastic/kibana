/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useTimeRange } from '../../hooks/use_time_range';
import { useSessionsStatus } from '../../application/sessions_status_provider';
import { ApplicationSloChips, PageSloCell } from './application_slo_chips';
import { CreateSloFlyout } from './create_slo_flyout';
import { createSlo } from './slo_api';
import { useSlos } from './slo_context';
import type { DigitalExperienceSlo } from './slo_items';

jest.mock('../../hooks/use_kibana_services');
jest.mock('../../hooks/use_time_range');
jest.mock('../../application/sessions_status_provider');
jest.mock('./slo_context');
jest.mock('./slo_api');

const slo = (overrides: Partial<DigitalExperienceSlo>): DigitalExperienceSlo => ({
  id: 'slo-1',
  instanceId: '*',
  name: 'Good LCP (shop)',
  templateId: 'lcp',
  serviceName: 'shop',
  pageUrl: null,
  status: 'HEALTHY',
  sliValue: 0.98,
  target: 0.95,
  errorBudgetRemaining: 0.6,
  threshold: 2500,
  ...overrides,
});

const openCreateSlo = jest.fn();
const openSloDetails = jest.fn();
const addSuccess = jest.fn();
const addWarning = jest.fn();

const mockSlos = (overrides: Partial<ReturnType<typeof useSlos>> = {}) =>
  jest.mocked(useSlos).mockReturnValue({
    available: true,
    canReadSlos: true,
    canWriteSlos: true,
    openCreateSlo,
    openSloDetails,
    slosRevision: 0,
    pageCounts: {},
    reportPageCount: jest.fn(),
    ...overrides,
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockSlos();
  jest.mocked(useTimeRange).mockReturnValue({
    timeRange: { rangeFrom: 'now-24h', rangeTo: 'now' },
  } as ReturnType<typeof useTimeRange>);
  jest.mocked(useKibanaServices).mockReturnValue({
    http: {},
    notifications: { toasts: { addSuccess, addWarning } },
    application: {
      getUrlForApp: (_app: string, { path }: { path: string }) => `/app/digital_experience${path}`,
    },
  } as unknown as ReturnType<typeof useKibanaServices>);
  jest.mocked(useSessionsStatus).mockReturnValue({
    status: { installed: true, mobile: { installed: false } },
  } as unknown as ReturnType<typeof useSessionsStatus>);
});

describe('ApplicationSloChips', () => {
  it('draws nothing without an application-wide SLO', () => {
    const { container } = render(
      <ApplicationSloChips slos={[slo({ pageUrl: '/cart' })]} serviceName="shop" />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('draws a chip for each SLO of the application, with its status', () => {
    render(
      <ApplicationSloChips
        serviceName="shop"
        slos={[
          slo({ status: 'VIOLATED', sliValue: 0.47 }),
          slo({ id: 'slo-2', templateId: 'ttfb', name: 'Good TTFB (shop)' }),
        ]}
      />
    );
    const chips = screen.getAllByTestId('digitalExperienceSloChip');
    expect(chips).toHaveLength(2);
    expect(chips[0]).toHaveAttribute('data-slo-status', 'VIOLATED');
    expect(chips[0]).toHaveTextContent('LCP 47%');
  });

  it('links a violated SLO to what counts against it, and opens its details', () => {
    render(
      <ApplicationSloChips
        slos={[slo({ status: 'VIOLATED', sliValue: 0.47 })]}
        serviceName="shop"
      />
    );
    fireEvent.click(screen.getByTestId('digitalExperienceSloChip'));

    expect(screen.getByTestId('digitalExperienceSloChipBreach')).toHaveAttribute(
      'href',
      expect.stringContaining('/app/digital_experience/shop?')
    );
    fireEvent.click(screen.getByTestId('digitalExperienceSloChipDetails'));
    expect(openSloDetails).toHaveBeenCalledWith(expect.objectContaining({ id: 'slo-1' }));
  });

  it('creates another SLO for the application from a badge after the chips', () => {
    render(<ApplicationSloChips slos={[slo({})]} serviceName="shop" />);
    fireEvent.click(screen.getByTestId('digitalExperienceOverviewCreateSlo'));
    expect(openCreateSlo).toHaveBeenCalledWith({ serviceName: 'shop' });
  });

  it('starts the badge of a mobile application on the crash-free SLO', () => {
    render(<ApplicationSloChips slos={[slo({})]} serviceName="shop-app" isMobile />);
    fireEvent.click(screen.getByTestId('digitalExperienceOverviewCreateSlo'));
    expect(openCreateSlo).toHaveBeenCalledWith({
      serviceName: 'shop-app',
      isMobile: true,
      templateId: 'crash_free_sessions',
    });
  });

  it('has no create badge for a user who cannot write SLOs', () => {
    mockSlos({ canWriteSlos: false });
    render(<ApplicationSloChips slos={[slo({})]} serviceName="shop" />);
    expect(screen.queryByTestId('digitalExperienceOverviewCreateSlo')).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceSloChip')).toBeInTheDocument();
  });

  it('has no breach link for a healthy SLO', () => {
    render(<ApplicationSloChips slos={[slo({})]} serviceName="shop" />);
    fireEvent.click(screen.getByTestId('digitalExperienceSloChip'));
    expect(screen.queryByTestId('digitalExperienceSloChipBreach')).not.toBeInTheDocument();
  });
});

describe('PageSloCell', () => {
  const prefill = { serviceName: 'shop' };

  it('creates an SLO for the page, which the label names', () => {
    render(<PageSloCell slos={[]} pageUrl="/cart" prefill={prefill} />);
    const button = screen.getByTestId('digitalExperienceTopPageCreateSlo');
    expect(button).toHaveAttribute('aria-label', 'Create SLO for /cart');
    fireEvent.click(button);
    expect(openCreateSlo).toHaveBeenCalledWith({
      serviceName: 'shop',
      scope: 'page',
      pageUrl: '/cart',
    });
  });

  it('has no button for a user who cannot write SLOs, and still shows the chips of the page', () => {
    mockSlos({ canWriteSlos: false });
    render(<PageSloCell slos={[slo({ pageUrl: '/cart' })]} pageUrl="/cart" prefill={prefill} />);
    expect(screen.queryByTestId('digitalExperienceTopPageCreateSlo')).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceTopPageSloChip')).toBeInTheDocument();
  });
});

describe('CreateSloFlyout', () => {
  const renderFlyout = (
    prefill: Parameters<typeof CreateSloFlyout>[0]['prefill'],
    onEditInSloEditor?: jest.Mock
  ) => {
    const onCreated = jest.fn();
    render(
      <CreateSloFlyout
        prefill={prefill}
        onClose={jest.fn()}
        onCreated={onCreated}
        onEditInSloEditor={onEditInSloEditor}
      />
    );
    return { onCreated };
  };

  it('hands the SLO as filled in on to the SLO editor, without creating it', () => {
    const onEditInSloEditor = jest.fn();
    renderFlyout(
      { serviceName: 'shop', templateId: 'cls', scope: 'groupByPage' },
      onEditInSloEditor
    );

    fireEvent.click(screen.getByTestId('digitalExperienceCreateSloEditInEditor'));

    expect(createSlo).not.toHaveBeenCalled();
    expect(onEditInSloEditor).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Good CLS by page (shop)',
        groupBy: ['attributes.url.template'],
        budgetingMethod: 'occurrences',
        tags: expect.arrayContaining(['digital-experience-slo:application:shop']),
      })
    );
  });

  it('has no SLO editor button without an SLO editor to hand it to', () => {
    renderFlyout({ serviceName: 'shop', templateId: 'lcp' });
    expect(screen.queryByTestId('digitalExperienceCreateSloEditInEditor')).not.toBeInTheDocument();
  });

  it('creates the SLO and says why a burn rate rule was not created', async () => {
    jest.mocked(createSlo).mockResolvedValue({
      id: 'slo-1',
      name: 'Good LCP (shop)',
      ruleCreated: false,
      ruleError: 'Forbidden',
    });
    const { onCreated } = renderFlyout({ serviceName: 'shop', templateId: 'lcp' });

    fireEvent.click(screen.getByTestId('digitalExperienceCreateSloSubmit'));

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(jest.mocked(createSlo).mock.calls[0][1]).toMatchObject({
      templateId: 'lcp',
      serviceName: 'shop',
    });
    expect(addSuccess).toHaveBeenCalled();
    expect(addWarning).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining('Forbidden') })
    );
  });

  it('warns when the browser summaries are not set up for a session SLO', () => {
    jest.mocked(useSessionsStatus).mockReturnValue({
      status: { installed: false, mobile: { installed: true } },
    } as unknown as ReturnType<typeof useSessionsStatus>);
    renderFlyout({ serviceName: 'shop', templateId: 'error_free_sessions' });
    expect(screen.getByTestId('digitalExperienceCreateSloSessionsNotice')).toBeInTheDocument();
  });

  it('checks the mobile summaries for the mobile crash-free SLO', () => {
    jest.mocked(useSessionsStatus).mockReturnValue({
      status: { installed: true, mobile: { installed: false } },
    } as unknown as ReturnType<typeof useSessionsStatus>);
    renderFlyout({ serviceName: 'shop-app', isMobile: true, templateId: 'crash_free_sessions' });
    expect(screen.getByTestId('digitalExperienceCreateSloSessionsNotice')).toBeInTheDocument();
  });
});
