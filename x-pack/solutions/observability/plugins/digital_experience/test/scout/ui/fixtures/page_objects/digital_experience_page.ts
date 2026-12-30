/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AppMenu } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import type {
  EuiBasicTableObject,
  EuiSelectableObject,
  KibanaUrl,
  Locator,
  ScoutPage,
} from '@kbn/scout-oblt';
import {
  MOBILE_FILTERS_URL_PARAM,
  mobileFiltersParam,
  type MobileFilterName,
  type MobileFilters,
} from '../../../../../common/mobile/mobile_filters';
import { TIME_RANGE } from '../../../common/fixtures/constants';

const APP_PATH = '/app/digital_experience';

const panelHeadingTestId = (title: string) => `embeddablePanelHeading-${title.replace(/\s/g, '')}`;

type OverviewFilterName =
  | 'browser'
  | 'os'
  | 'device'
  | 'country'
  | 'appVersion'
  | 'pageUrl'
  | 'pageContains';

/** The KPIs of the mobile page's row. */
type MobileKpi =
  | 'Sessions'
  | 'Users'
  | 'CrashRate'
  | 'CrashFreeSessions'
  | 'CrashFreeUsers'
  | 'ErrorRate'
  | 'ColdStart'
  | 'WarmStart';

export class DigitalExperiencePage {
  public readonly mainContainer: Locator;
  public readonly applicationsTable: EuiBasicTableObject;
  public readonly environmentFilter: Locator;
  public readonly environmentList: EuiSelectableObject;
  public readonly sourceFilter: Locator;
  public readonly sourceList: EuiSelectableObject;
  public readonly search: Locator;
  public readonly summary: Locator;
  public readonly pageLoadsChart: Locator;
  public readonly sessionsRetention: Locator;
  public readonly otelOverviewKpis: Locator;
  public readonly otelOverviewVitals: Locator;
  public readonly otelOverviewTrends: Locator;
  public readonly otelOverviewLoadTimeTrend: Locator;
  public readonly otelOverviewSessionsTrend: Locator;
  public readonly otelOverviewPageLoads: Locator;
  public readonly otelOverviewTopPages: Locator;
  public readonly otelOverviewApdexThreshold: Locator;
  public readonly otelOverviewExperienceScore: Locator;
  public readonly otelOverviewExperienceScoreTrend: Locator;
  public readonly apdexThresholdEdit: Locator;
  public readonly apdexThresholdInput: Locator;
  public readonly apdexThresholdSave: Locator;
  public readonly topPageApdex: Locator;
  public readonly applicationsSessionApdexHeader: Locator;
  public readonly sessionsExperienceFilter: Locator;
  public readonly otelOverviewBreakdowns: Locator;
  public readonly otelOverviewCountries: Locator;
  public readonly errorsTab: Locator;
  public readonly errorsPanel: Locator;
  /** The errors panel once it has loaded and has no error to list; not while it is loading. */
  public readonly errorsPanelEmpty: Locator;
  public readonly errorFlyout: Locator;
  public readonly errorsViewAll: Locator;
  public readonly networkTab: Locator;
  public readonly networkHttpRequests: Locator;
  public readonly networkSlowestResources: Locator;
  public readonly otelOverviewTopClicks: Locator;
  public readonly otelOverviewFrustration: Locator;
  public readonly frustrationDashboardLink: Locator;
  /** The loading placeholders still on the page: panels that have not drawn their data yet. */
  public readonly loadingPanels: Locator;
  public readonly frustrationPageTitle: Locator;
  public readonly frustrationDashboardSlot: Locator;
  public readonly frustrationDashboardErrors: Locator;
  public readonly frustrationPanelsRendering: Locator;
  public readonly frustrationSaveAsDashboard: Locator;
  public readonly appMenu: AppMenu;
  public readonly overviewClearFilters: Locator;
  public readonly overviewAllFilters: Locator;
  public readonly overviewFiltersFlyout: Locator;
  public readonly overviewFiltersOverlay: Locator;
  public readonly overviewFiltersAutoApply: Locator;
  public readonly overviewFiltersApply: Locator;
  public readonly overviewFiltersCancel: Locator;
  public readonly overviewFiltersReset: Locator;
  public readonly overviewPercentile: Locator;
  public readonly overviewKuery: Locator;
  public readonly overviewKueryError: Locator;
  public readonly overviewLoadTime: Locator;
  public readonly overviewDatePicker: Locator;
  public readonly overviewEmpty: Locator;
  public readonly overviewTab: Locator;
  public readonly sessionsTab: Locator;
  public readonly sessionsTable: EuiBasicTableObject;
  public readonly sessionsSearch: Locator;
  public readonly sessionsChart: Locator;
  public readonly sessionsColumnHeaders: Locator;
  public readonly sessionsColumnSelector: Locator;
  public readonly sessionsClearFilters: Locator;
  public readonly sessionsKpis: Locator;
  public readonly sessionsEmpty: Locator;
  public readonly sessionSummary: Locator;
  public readonly sessionBack: Locator;
  public readonly sessionWaterfallSegments: Locator;
  public readonly sessionWaterfallErrors: Locator;
  public readonly sessionPageVisits: Locator;
  public readonly breadcrumbs: Locator;
  public readonly navEntry: Locator;
  public readonly legacyNavEntry: Locator;
  public readonly projectNavEntry: Locator;
  public readonly apmTracesNavEntry: Locator;
  public readonly fatalErrorScreen: Locator;
  public readonly appNotFound: Locator;
  public readonly permissionDenied: Locator;
  public readonly classicRumPageLoadMetric: Locator;
  public readonly classicRumServiceSelect: Locator;
  public readonly mobileTab: Locator;
  public readonly mobileApplicationsTable: EuiBasicTableObject;
  public readonly mobileKpis: Locator;
  public readonly mobileReleaseHealth: Locator;
  public readonly mobileReleaseTable: Locator;
  public readonly mobileReleaseCrashRateChart: Locator;
  public readonly mobileReleaseErrorRateChart: Locator;
  public readonly mobileReleaseAdoptionChart: Locator;
  public readonly mobileStability: Locator;
  public readonly mobileCrashRateChart: Locator;
  public readonly mobileAnrsChart: Locator;
  public readonly mobileHangsChart: Locator;
  public readonly mobileAnrRate: Locator;
  public readonly mobileHangUserRate: Locator;
  public readonly mobileHangSessionRate: Locator;
  public readonly mobileHangDurationsChart: Locator;
  public readonly mobilePerformance: Locator;
  public readonly mobileColdStartChart: Locator;
  public readonly mobileWarmStartChart: Locator;
  public readonly mobilePagePlatforms: Locator;
  public readonly mobileAllFilters: Locator;
  public readonly mobileFiltersFlyout: Locator;
  public readonly mobileFiltersAutoApply: Locator;
  public readonly mobileFiltersOverlay: Locator;
  public readonly mobileFiltersSearch: Locator;
  public readonly mobileFiltersApply: Locator;
  public readonly mobileClearFilters: Locator;
  public readonly mobileOverviewSavedViews: Locator;
  public readonly mobileCrashesSavedViews: Locator;
  public readonly mobileCompareToggle: Locator;
  public readonly mobileOpenInDiscover: Locator;
  public readonly mobileOverviewTab: Locator;
  public readonly mobileSessionsTab: Locator;
  public readonly mobileSessionsTable: Locator;
  public readonly mobileSessionDetailPage: Locator;
  public readonly mobileSessionTimeline: Locator;
  /** The rows of the mobile Sessions tab's table. */
  public readonly mobileSessionRows: Locator;
  /** The rating cells of those rows, one per row while the Experience column is shown. */
  public readonly mobileSessionRatings: Locator;
  /** The Sessions tab's filter by experience rating. */
  public readonly mobileSessionsExperience: Locator;
  public readonly mobileSessionsSummaryPanel: Locator;
  public readonly mobileTimelineEvents: Locator;
  public readonly mobileTimelineCrash: Locator;
  public readonly mobileTimelineJumpToCrash: Locator;
  public readonly mobileCrashesTab: Locator;
  public readonly mobileNetworkTab: Locator;
  public readonly mobileNetworkEndpoints: Locator;
  /** The Network tab's warning that the user can't read every traces index. */
  public readonly mobileNetworkPartialAccess: Locator;
  public readonly mobileCrashGroupLinks: Locator;
  /** The Crashes tab's prompt once its request answers with no groups. */
  public readonly mobileCrashesEmpty: Locator;
  public readonly mobileCrashGroupNewBadges: Locator;
  public readonly mobileCrashFlyout: Locator;
  public readonly mobileCrashStacktrace: Locator;
  public readonly mobileCrashTimeline: EuiBasicTableObject;
  public readonly mobileCrashOpenSession: Locator;
  public readonly mobileCrashKindFreezes: Locator;
  public readonly mobileCrashContext: Locator;
  public readonly platformFilter: Locator;
  public readonly platformList: EuiSelectableObject;

  constructor(
    private readonly page: ScoutPage,
    private readonly kbnUrl: KibanaUrl
  ) {
    this.mainContainer = page.getByTestId('digitalExperienceMainContainer');
    this.applicationsTable = page.components.basicTable('digitalExperienceApplicationsTable');
    this.environmentFilter = page.getByTestId('digitalExperienceEnvironmentFilter');
    this.environmentList = page.components.selectable('digitalExperienceEnvironmentFilterList');
    this.sourceFilter = page.getByTestId('digitalExperienceSourceFilter');
    this.sourceList = page.components.selectable('digitalExperienceSourceFilterList');
    this.search = page.getByTestId('digitalExperienceApplicationsSearch');
    this.summary = page.getByTestId('digitalExperienceApplicationsSummary');
    this.pageLoadsChart = page.getByTestId('digitalExperiencePageLoadsChart');
    this.sessionsRetention = page.getByTestId('digitalExperienceSessionsRetention');
    this.otelOverviewKpis = page.getByTestId('digitalExperienceOverviewKpis');
    this.otelOverviewVitals = page.getByTestId('digitalExperienceOverviewVitals');
    this.otelOverviewTrends = page.getByTestId('digitalExperienceOverviewTrends');
    this.otelOverviewLoadTimeTrend = page.getByTestId('digitalExperienceOverviewLoadTimeTrend');
    this.otelOverviewSessionsTrend = page.getByTestId('digitalExperienceOverviewSessionsTrend');
    this.otelOverviewPageLoads = page.getByTestId('digitalExperienceOverviewPageLoads');
    this.otelOverviewTopPages = page.getByTestId('digitalExperienceOverviewTopPages');
    this.otelOverviewApdexThreshold = page.getByTestId('digitalExperienceOverviewApdexThreshold');
    this.otelOverviewExperienceScore = page.getByTestId(
      'digitalExperienceOverviewExperienceScoreValue'
    );
    this.otelOverviewExperienceScoreTrend = page.getByTestId(
      'digitalExperienceOverviewExperienceScoreTrend'
    );
    this.apdexThresholdEdit = page.getByTestId('digitalExperienceOverviewApdexEdit');
    this.apdexThresholdInput = page.getByTestId('digitalExperienceApdexThresholdInput');
    this.apdexThresholdSave = page.getByTestId('digitalExperienceApdexThresholdSave');
    this.topPageApdex = page.getByTestId('digitalExperienceTopPageApdex');
    this.applicationsSessionApdexHeader = page.getByRole('columnheader', {
      name: /Session Apdex/,
    });
    this.sessionsExperienceFilter = page.getByTestId('digitalExperienceSessionsExperienceFilter');
    this.otelOverviewBreakdowns = page.getByTestId('digitalExperienceOverviewBreakdowns');
    this.otelOverviewCountries = page.getByTestId('digitalExperienceOverviewCountries');
    this.errorsTab = page.getByTestId('digitalExperienceTab-errors');
    this.errorsPanel = page.getByTestId('digitalExperienceErrorsPanel');
    this.errorsPanelEmpty = page.getByTestId('digitalExperienceErrorsPanelEmpty');
    this.errorFlyout = page.getByTestId('digitalExperienceErrorFlyout');
    this.errorsViewAll = page.getByTestId('digitalExperienceErrorsViewAll');
    this.networkTab = page.getByTestId('digitalExperienceTab-network');
    this.networkHttpRequests = page.getByTestId('digitalExperienceNetworkHttpRequests');
    this.networkSlowestResources = page.getByTestId('digitalExperienceNetworkSlowestResources');
    this.otelOverviewTopClicks = page.getByTestId('digitalExperienceOverviewTopClicks');
    this.otelOverviewFrustration = page.getByTestId('digitalExperienceOverviewFrustration');
    this.loadingPanels = page.locator(
      '[data-test-subj="euiSkeletonLoadingAriaWrapper"][aria-busy="true"]'
    );
    this.frustrationDashboardLink = page.getByTestId(
      'digitalExperienceOverviewFrustrationDashboardLink'
    );
    this.frustrationPageTitle = page.getByRole('heading', {
      level: 1,
      name: 'Frustration signals',
    });
    this.frustrationDashboardSlot = page.getByTestId('digitalExperienceFrustrationDashboardSlot');
    this.frustrationDashboardErrors = this.frustrationDashboardSlot.locator(
      '[data-test-subj="embeddableError"], [data-test-subj="embeddable-lens-failure"]'
    );
    this.frustrationPanelsRendering = this.frustrationDashboardSlot.locator(
      '[data-test-subj="embeddablePanel"]:not([data-render-complete="true"])'
    );
    this.frustrationSaveAsDashboard = page.getByTestId(
      'digitalExperienceFrustrationSaveAsDashboard'
    );
    this.appMenu = new AppMenu(page);
    this.overviewClearFilters = page.getByTestId('digitalExperienceOverviewClearFilters');
    this.overviewAllFilters = page.getByTestId('digitalExperienceOverviewAllFilters');
    this.overviewFiltersFlyout = page.getByTestId('digitalExperienceOverviewFiltersFlyout');
    this.overviewFiltersOverlay = page.getByTestId('digitalExperienceOverviewFiltersFlyoutOverlay');
    this.overviewFiltersAutoApply = page.getByTestId('digitalExperienceOverviewFiltersAutoApply');
    this.overviewFiltersApply = page.getByTestId('digitalExperienceOverviewFiltersApply');
    this.overviewFiltersCancel = page.getByTestId('digitalExperienceOverviewFiltersCancel');
    this.overviewFiltersReset = page.getByTestId('digitalExperienceOverviewFiltersReset');
    this.overviewPercentile = page.getByTestId('digitalExperienceOverviewPercentile');
    // The KQL bar's text area carries the bar's test subject.
    this.overviewKuery = page.getByTestId('digitalExperienceOverviewSearchBar');
    this.overviewKueryError = page.getByTestId('digitalExperienceOverviewKueryError');
    this.overviewLoadTime = page.getByTestId('digitalExperienceOverviewLoadTime');
    this.overviewDatePicker = page.getByTestId('dateRangePickerControlButton');
    this.overviewEmpty = page.getByTestId('digitalExperienceOverviewEmpty');
    this.overviewTab = page.getByTestId('digitalExperienceTab-overview');
    this.sessionsTab = page.getByTestId('digitalExperienceTab-sessions');
    this.sessionsTable = page.components.basicTable('digitalExperienceSessionsTable');
    this.sessionsSearch = page.getByTestId('digitalExperienceSessionsSearch');
    this.sessionsChart = page.getByTestId('digitalExperienceSessionsChart');
    this.sessionsColumnHeaders = page
      .getByTestId('digitalExperienceSessionsTable')
      .getByRole('columnheader');
    this.sessionsColumnSelector = page.getByTestId('digitalExperienceColumnSelector');
    this.sessionsClearFilters = page.getByTestId('digitalExperienceSessionsClearFilters');
    this.sessionsKpis = page.getByTestId('digitalExperienceSessionsKpis');
    this.sessionsEmpty = page.getByTestId('digitalExperienceSessionsEmpty');
    this.sessionSummary = page.getByTestId('digitalExperienceSessionSummary');
    // The session page's AppHeader back control.
    this.sessionBack = page.getByTestId('appHeaderBack');
    this.sessionWaterfallSegments = page.getByTestId('digitalExperienceSessionWaterfallSegment');
    this.sessionWaterfallErrors = page.getByTestId('digitalExperienceSessionWaterfallError');
    this.sessionPageVisits = page.getByTestId('digitalExperiencePageVisit');
    this.breadcrumbs = page.getByTestId('breadcrumbs');
    this.navEntry = page.getByTestId('observability-nav-digital_experience-applications');
    this.legacyNavEntry = page.getByTestId('observability-nav-ux-dashboard');
    this.projectNavEntry = page.getByTestId(/nav-item-deepLinkId-digital_experience/);
    this.apmTracesNavEntry = page.getByTestId('observability-nav-apm-traces');
    this.fatalErrorScreen = page.getByTestId('fatalErrorScreen');
    this.appNotFound = page.getByTestId('appNotFoundPageContent');
    // The server denies the app route itself when the role has no digital_experience privilege.
    this.permissionDenied = page.getByTestId('ResetSessionButton');
    this.classicRumPageLoadMetric = page.getByTestId('uxClientMetrics-totalPageLoad');
    this.classicRumServiceSelect = page.getByTestId('uxServiceNameFilterSelect');
    this.mobileTab = page.getByTestId('digitalExperienceApplicationTypeTab-mobile');
    this.mobileApplicationsTable = page.components.basicTable(
      'digitalExperienceMobileApplicationsTable'
    );
    this.mobileKpis = page.getByTestId('digitalExperienceMobileKpis');
    this.mobileReleaseHealth = page.getByTestId('digitalExperienceMobileReleaseHealth');
    this.mobileReleaseTable = page.getByTestId('digitalExperienceMobileReleaseTable');
    this.mobileReleaseCrashRateChart = page.getByTestId(
      'digitalExperienceMobileReleaseCrashRateChart'
    );
    this.mobileReleaseErrorRateChart = page.getByTestId(
      'digitalExperienceMobileReleaseErrorRateChart'
    );
    this.mobileReleaseAdoptionChart = page.getByTestId(
      'digitalExperienceMobileReleaseAdoptionChart'
    );
    this.mobileStability = page.getByTestId('digitalExperienceMobileStability');
    this.mobileCrashRateChart = page.getByTestId('digitalExperienceMobileCrashRateChart');
    this.mobileAnrsChart = page.getByTestId('digitalExperienceMobileAnrsChart');
    this.mobileHangsChart = page.getByTestId('digitalExperienceMobileHangsChart');
    this.mobileAnrRate = page.getByTestId('digitalExperienceMobileAnrRate');
    this.mobileHangUserRate = page.getByTestId('digitalExperienceMobileHangUserRate');
    this.mobileHangSessionRate = page.getByTestId('digitalExperienceMobileHangSessionRate');
    this.mobileHangDurationsChart = page.getByTestId('digitalExperienceMobileHangDurationsChart');
    this.mobilePerformance = page.getByTestId('digitalExperienceMobilePerformance');
    this.mobileColdStartChart = page.getByTestId('digitalExperienceMobileColdStartChart');
    this.mobileWarmStartChart = page.getByTestId('digitalExperienceMobileWarmStartChart');
    // The header's badges, one per platform the application reported on.
    this.mobilePagePlatforms = page.getByTestId(/^digitalExperienceMobilePlatformBadge-/);
    this.mobileAllFilters = page.getByTestId('digitalExperienceMobileToolbarAllFilters');
    this.mobileFiltersFlyout = page.getByTestId('digitalExperienceMobileToolbarFiltersFlyout');
    this.mobileFiltersAutoApply = page.getByTestId(
      'digitalExperienceMobileToolbarFiltersAutoApply'
    );
    this.mobileFiltersOverlay = page.getByTestId(
      'digitalExperienceMobileToolbarFiltersFlyoutOverlay'
    );
    this.mobileFiltersSearch = page.getByTestId(
      'digitalExperienceMobileToolbarFiltersFlyoutSearch'
    );
    this.mobileFiltersApply = page.getByTestId('digitalExperienceMobileToolbarFiltersApply');
    this.mobileClearFilters = page.getByTestId('digitalExperienceMobileToolbarClearFilters');
    this.mobileOverviewSavedViews = page.getByTestId('digitalExperienceMobileOverviewSavedViews');
    this.mobileCrashesSavedViews = page.getByTestId('digitalExperienceMobileCrashesSavedViews');
    this.mobileCompareToggle = page.getByTestId('digitalExperienceMobileCompareToggle');
    this.mobileOpenInDiscover = page.getByTestId('digitalExperienceMobileOpenInDiscover');
    this.mobileOverviewTab = page.getByTestId('digitalExperienceTab-overview');
    this.mobileSessionsTab = page.getByTestId('digitalExperienceTab-sessions');
    this.mobileSessionsTable = page.getByTestId('digitalExperienceMobileSessionsTable');
    this.mobileSessionDetailPage = page.getByTestId('digitalExperienceMobileSessionDetailPage');
    this.mobileSessionTimeline = page.getByTestId('digitalExperienceMobileSessionTimeline');
    this.mobileSessionRows = page.locator('[data-test-subj^="digitalExperienceMobileSessionRow-"]');
    this.mobileSessionRatings = page.locator(
      '[data-test-subj^="digitalExperienceMobileSessionExperience-"]'
    );
    this.mobileSessionsExperience = page.getByTestId('digitalExperienceMobileSessionsExperience');
    this.mobileSessionsSummaryPanel = page.getByTestId('digitalExperienceMobileSessionSummary');
    this.mobileTimelineEvents = page.locator(
      '[data-test-subj^="digitalExperienceMobileTimelineEvent-"]'
    );
    this.mobileTimelineCrash = page.getByTestId('digitalExperienceMobileTimelineEvent-crash');
    this.mobileTimelineJumpToCrash = page.getByTestId('digitalExperienceMobileTimelineJumpCrash');
    this.mobileCrashesTab = page.getByTestId('digitalExperienceTab-crashes');
    this.mobileNetworkTab = page.getByTestId('digitalExperienceTab-network');
    this.mobileNetworkEndpoints = page.getByTestId('digitalExperienceMobileNetworkEndpoints');
    this.mobileNetworkPartialAccess = page.getByTestId(
      'digitalExperienceMobileNetworkPartialAccess'
    );
    this.mobileCrashGroupLinks = page.getByTestId('digitalExperienceMobileCrashGroup');
    this.mobileCrashesEmpty = page.getByTestId('digitalExperienceMobileCrashesEmpty');
    this.mobileCrashGroupNewBadges = page.getByTestId('digitalExperienceMobileCrashGroupNew');
    this.mobileCrashFlyout = page.getByTestId('digitalExperienceMobileCrashFlyout');
    this.mobileCrashStacktrace = page.getByTestId('digitalExperienceMobileCrashStacktrace');
    this.mobileCrashTimeline = page.components.basicTable('digitalExperienceMobileCrashTimeline');
    this.mobileCrashOpenSession = page.getByTestId('digitalExperienceMobileCrashOpenSession');
    this.mobileCrashKindFreezes = page.getByTestId('digitalExperienceMobileCrashKindFreezes');
    this.mobileCrashContext = page.getByTestId('digitalExperienceMobileCrashContext');
    this.platformFilter = page.getByTestId('digitalExperiencePlatformFilter');
    this.platformList = page.components.selectable('digitalExperiencePlatformFilterList');
  }

  /** The link that opens a mobile application's page, by its exact name. */
  mobileApplicationLink(serviceName: string): Locator {
    return this.mobileApplicationsTable.rows.getByRole('link', { name: serviceName, exact: true });
  }

  /** The row of a mobile application in the Mobile tab's table, by its exact name. */
  mobileApplicationRow(serviceName: string): Locator {
    return this.mobileApplicationsTable.rows.filter({
      has: this.page.getByRole('link', { name: serviceName, exact: true }),
    });
  }

  /**
   * The legend item of the series `name` in a chart of the mobile Overview (`chart`), which only
   * shows once the chart is drawn. `@elastic/charts` gives it no test subject, so it is the list
   * item labelled exactly `name`, which the panel's title of the same name is not.
   */
  mobileChartSeries(chart: Locator, name: string): Locator {
    return chart.getByRole('listitem').filter({ has: this.page.getByText(name, { exact: true }) });
  }

  mobileFilter(name: MobileFilterName): Locator {
    return this.page.getByTestId(`digitalExperienceMobileFilter-${name}`);
  }

  mobileFilterOption(name: MobileFilterName, value: string): Locator {
    return this.page.getByTestId(`digitalExperienceMobileFilter-${name}Option-${value}`);
  }

  mobileFilterExclude(name: MobileFilterName, value: string): Locator {
    return this.page.getByTestId(`digitalExperienceMobileFilter-${name}Option-${value}-exclude`);
  }

  mobilePill(name: MobileFilterName, { exclude = false }: { exclude?: boolean } = {}): Locator {
    return this.page.getByTestId(
      `digitalExperienceMobileToolbarPill-${name}${exclude ? '-excluded' : ''}`
    );
  }

  mobileFlyoutOption(name: MobileFilterName, value: string): Locator {
    return this.mobileFiltersFlyout.getByTestId(
      `digitalExperienceMobileToolbarFiltersFlyout-${name}Option-${value}`
    );
  }

  async applyMobileCrashesView(name: string): Promise<void> {
    await this.mobileCrashesSavedViews.click();
    await this.page.getByTestId(`digitalExperienceSavedViewApply-${name}`).click();
  }

  /** The mobile page's filters in the URL, read as the page reads them. */
  mobileFiltersInUrl(): MobileFilters {
    const param = new URL(this.page.url()).searchParams.get(MOBILE_FILTERS_URL_PARAM);
    return mobileFiltersParam.read(param ?? undefined);
  }

  /** The control in the Release health table that adds `release` to the page's release filter. */
  mobileReleaseFilter(release: string): Locator {
    return this.mobileReleaseTable.getByRole('button', {
      name: `Filter by release ${release}`,
      exact: true,
    });
  }

  /** A selected release's pill in the Release health table, which takes it off the filter. */
  mobileReleaseFilterRemove(release: string): Locator {
    return this.mobileReleaseTable.getByRole('button', {
      name: `Stop filtering by release ${release}`,
      exact: true,
    });
  }

  /** The value of a KPI of the mobile page, e.g. `Sessions`. */
  mobileKpiValue(kpi: MobileKpi): Locator {
    return this.page.getByTestId(`digitalExperienceMobileKpi${kpi}Value`);
  }

  /** A mobile KPI's change against the previous period, shown with Compare on. */
  mobileKpiChange(kpi: MobileKpi): Locator {
    return this.page.getByTestId(`digitalExperienceMobileKpi${kpi}Change`);
  }

  /** A mobile KPI's value in the previous period, shown with Compare on. */
  mobileKpiPrevious(kpi: MobileKpi): Locator {
    return this.page.getByTestId(`digitalExperienceMobileKpi${kpi}Previous`);
  }

  /** Turns Compare on or off from the mobile page's Health summary. */
  async toggleMobileCompare(): Promise<void> {
    await this.mobileCompareToggle.click();
  }

  /** Narrows the Mobile tab to one platform by its label, `Android` or `iOS`. */
  async selectPlatform(label: 'Android' | 'iOS'): Promise<void> {
    await this.platformFilter.click();
    await this.platformList.selectOption(label);
  }

  /** Opens the list with the given URL query, by default only the time range. */
  async gotoApplications(query: Record<string, string> = TIME_RANGE): Promise<void> {
    await this.page.goto(this.kbnUrl.get(`${APP_PATH}?${new URLSearchParams(query)}`));
  }

  /**
   * Opens the frustration dashboard from the Overview's link. Panels above the link grow as their
   * data arrives and move it, so it is clicked once the page has drawn them.
   */
  async openFrustrationDashboard(): Promise<void> {
    await expect(this.frustrationDashboardLink).toBeVisible();
    await expect(this.loadingPanels).toHaveCount(0);
    await this.frustrationDashboardLink.click();
  }

  /** Waits until the mobile Overview has drawn its KPIs and none of its panels is still loading. */
  async waitForMobileKpisLoaded(): Promise<void> {
    await expect(this.mobileKpis).toBeVisible();
    await expect(this.loadingPanels).toHaveCount(0);
  }

  /** Opens the Overview with the given URL query, by default only the time range. */
  async gotoApplication(
    serviceName: string,
    query: Record<string, string> = TIME_RANGE
  ): Promise<void> {
    await this.page.goto(
      this.kbnUrl.get(`${APP_PATH}/${serviceName}?${new URLSearchParams(query)}`)
    );
  }

  /** Opens the Sessions tab of an EDOT Browser application, with more list params if given. */
  async gotoSessions(
    serviceName: string,
    query: Record<string, string> = {},
    timeRange: Record<string, string> = TIME_RANGE
  ): Promise<void> {
    const search = new URLSearchParams({ ...timeRange, source: 'otel', ...query });
    await this.page.goto(this.kbnUrl.get(`${APP_PATH}/${serviceName}/sessions?${search}`));
  }

  /** Opens a mobile application's Sessions tab with the given URL query, by default the time range. */
  async gotoMobileSessions(
    serviceName: string,
    query: Record<string, string> = {},
    timeRange: Record<string, string> = TIME_RANGE
  ): Promise<void> {
    const search = new URLSearchParams({
      ...timeRange,
      source: 'otel',
      applicationType: 'mobile',
      ...query,
    });
    await this.page.goto(this.kbnUrl.get(`${APP_PATH}/${serviceName}/sessions?${search}`));
  }

  /** An issue tile of the mobile Sessions tab, e.g. `crashes`: a click anywhere on it toggles it. */
  mobileSessionsTile(issue: 'crashes' | 'freezes' | 'errors' | 'failedRequests'): Locator {
    return this.page.getByTestId(`digitalExperienceMobileSessionsTile-${issue}`);
  }

  /** The checkbox of an issue tile of the mobile Sessions tab, e.g. `crashes`. */
  mobileSessionsIssue(issue: 'crashes' | 'freezes' | 'errors' | 'failedRequests'): Locator {
    return this.page.getByTestId(`digitalExperienceMobileSessionsIssue-${issue}`);
  }

  /** A row of the mobile Sessions tab's table, by its session ID. */
  mobileSessionRow(sessionId: string): Locator {
    return this.page.getByTestId(`digitalExperienceMobileSessionRow-${sessionId}`);
  }

  /** Opens a mobile application's Crashes tab with the given URL query, by default the time range. */
  async gotoMobileCrashes(
    serviceName: string,
    query: Record<string, string> = {},
    timeRange: Record<string, string> = TIME_RANGE
  ): Promise<void> {
    const search = new URLSearchParams({
      ...timeRange,
      source: 'otel',
      applicationType: 'mobile',
      ...query,
    });
    await this.page.goto(this.kbnUrl.get(`${APP_PATH}/${serviceName}/crashes?${search}`));
  }

  async gotoLegacyUserExperience(): Promise<void> {
    await this.page.goto(this.kbnUrl.get('/app/ux'));
  }

  applicationLink(serviceName: string): Locator {
    // By text, not accessible name: a search highlight adds screen-reader markers to the name.
    return this.applicationsTable.rows
      .getByTestId('digitalExperienceApplicationLink')
      .filter({ hasText: serviceName });
  }

  applicationRow(serviceName: string): Locator {
    return this.applicationsTable.rows.filter({
      has: this.page.getByRole('link', { name: serviceName, exact: true }),
    });
  }

  /** The Session Apdex cell of a row: its score and "T = …" line. */
  applicationExperienceScore(serviceName: string): Locator {
    return this.applicationRow(serviceName).getByTestId('digitalExperienceExperienceScore');
  }

  /** The Apdex cell of a top page's row, found by its path. */
  topPageApdexOf(path: string): Locator {
    return this.otelOverviewTopPages
      .getByRole('row')
      .filter({ has: this.overviewTopPageFilter(path) })
      .getByTestId('digitalExperienceTopPageApdex');
  }

  /** Narrows the sessions to one experience rating by its label, e.g. `Frustrated`. */
  async selectSessionsExperience(rating: string): Promise<void> {
    await this.sessionsExperienceFilter.click();
    await this.page
      .getByTestId('digitalExperienceSessionsExperienceFilterList')
      .getByRole('option', { name: rating, exact: true })
      .click();
  }

  /** The Experience badge of a session's row, by rating (`good`, `tolerating`, `frustrated`). */
  sessionExperience(rating: 'good' | 'tolerating' | 'frustrated'): Locator {
    return this.page.getByTestId(`digitalExperienceSessionExperience-${rating}`);
  }

  /** The source badge of a row, rendered from the same source its application link points at. */
  applicationSource(serviceName: string): Locator {
    return this.applicationRow(serviceName).getByTestId('digitalExperienceApplicationSource');
  }

  classicDataHint(serviceName: string): Locator {
    return this.applicationRow(serviceName).getByTestId('digitalExperienceClassicDataHint');
  }

  /** The cell of a crash or freeze group's type, with its link and its New badge. */
  mobileCrashGroupCell(type: string): Locator {
    return this.page
      .getByRole('cell')
      .filter({ has: this.mobileCrashGroupLinks.filter({ hasText: type }) });
  }

  /** Picks an environment by its label, e.g. `staging` or `Not defined`. */
  async selectEnvironment(label: string): Promise<void> {
    await this.environmentFilter.click();
    await this.environmentList.selectOption(label);
  }

  /** The button of an Overview filter, e.g. `browser`; its list opens on click. */
  overviewFilter(name: OverviewFilterName): Locator {
    return this.page.getByTestId(`digitalExperienceOverviewFilter-${name}`);
  }

  /** The list of an Overview filter's popover, with the values and their page loads. */
  overviewFilterList(name: OverviewFilterName): Locator {
    return this.page.getByTestId(`digitalExperienceOverviewFilter-${name}List`);
  }

  /** The checkbox of a value in an Overview filter's popover; open the popover first. */
  overviewFilterOption(name: OverviewFilterName, value: string): Locator {
    return this.page.getByTestId(`digitalExperienceOverviewFilter-${name}Option-${value}`);
  }

  /**
   * The pill of the values a filter includes, or with `exclude` the values it excludes, e.g.
   * `('browser')`; its cross removes those values.
   */
  overviewPill(name: OverviewFilterName, { exclude = false }: { exclude?: boolean } = {}): Locator {
    return this.page.getByTestId(
      `digitalExperienceOverviewPill-${name}${exclude ? '-excluded' : ''}`
    );
  }

  /** The button that excludes a value in an Overview filter's popover. */
  overviewFilterExclude(name: OverviewFilterName, value: string): Locator {
    return this.page.getByTestId(`digitalExperienceOverviewFilter-${name}Option-${value}-exclude`);
  }

  /** The row of the breakdowns that filters the Overview by a value, e.g. `('browser', 'Safari')`. */
  overviewBreakdownFilter(name: 'browser' | 'os' | 'device', value: string): Locator {
    return this.page.getByTestId(`digitalExperienceOverviewBreakdownFilter-${name}-${value}`);
  }

  /** The row of the top pages that filters the Overview by a page, found by its path. */
  overviewTopPageFilter(path: string): Locator {
    return this.page
      .getByTestId('digitalExperienceOverviewTopPageFilter')
      .filter({ hasText: path });
  }

  /** Includes one value of a filter, e.g. `('browser', 'Firefox')`, and closes the popover. */
  async selectOverviewFilter(name: OverviewFilterName, value: string): Promise<void> {
    await this.overviewFilter(name).click();
    await this.overviewFilterOption(name, value).click();
    await this.page.keyboard.press('Escape');
  }

  /** Excludes one value of a filter, e.g. `('browser', 'Firefox')`, and closes the popover. */
  async excludeOverviewFilter(name: OverviewFilterName, value: string): Promise<void> {
    await this.overviewFilter(name).click();
    await this.overviewFilterExclude(name, value).click();
    await this.page.keyboard.press('Escape');
  }

  async expandOverviewFilter(label: string): Promise<void> {
    await this.overviewFiltersFlyout
      .getByRole('button', { name: label, exact: true, expanded: false })
      .click();
  }

  overviewFlyoutValues(name: OverviewFilterName): Locator {
    return this.overviewFiltersFlyout.getByTestId(
      `digitalExperienceOverviewFiltersFlyout-${name}Values`
    );
  }

  /** The checkbox of a value in the "All filters" flyout. */
  overviewFlyoutOption(name: OverviewFilterName, value: string): Locator {
    return this.overviewFiltersFlyout.getByTestId(
      `digitalExperienceOverviewFiltersFlyout-${name}Option-${value}`
    );
  }

  /** The button that excludes a value in the "All filters" flyout. */
  overviewFlyoutExclude(name: OverviewFilterName, value: string): Locator {
    return this.overviewFiltersFlyout.getByTestId(
      `digitalExperienceOverviewFiltersFlyout-${name}Option-${value}-exclude`
    );
  }

  /** Writes text the page URL contains in the "All filters" flyout, and adds it. */
  async addOverviewFlyoutText(text: string): Promise<void> {
    await this.overviewFiltersFlyout
      .getByTestId('digitalExperienceOverviewFiltersFlyout-pageContainsTextInput')
      .fill(text);
    await this.overviewFiltersFlyout
      .getByTestId('digitalExperienceOverviewFiltersFlyout-pageContainsTextAdd')
      .click();
  }

  /** Types a KQL query in the Overview's bar and submits it. */
  async submitOverviewKuery(kuery: string): Promise<void> {
    // Clicking moves the pointer onto the bar, off the suggestions that open under it: a hovered
    // suggestion is the one Enter would pick.
    await this.overviewKuery.click();
    // The bar submits the query it holds as a prop, which a fill() that Enter follows at once can
    // race with: type it, as the shared query bar helper does.
    await this.overviewKuery.clear();
    await this.overviewKuery.pressSequentially(kuery);
    await this.overviewKuery.press('Enter');
  }

  /** Shows one source, e.g. `Classic RUM`, or `All sources`. */
  async selectSource(label: string): Promise<void> {
    await this.sourceFilter.click();
    await this.sourceList.selectOption(label);
  }

  /** The row of an element in the Overview's Frustration panel, found by its CSS selector. */
  frustrationRow(selector: string): Locator {
    return this.page.getByTestId(`digitalExperienceOverviewFrustrationRow-${selector}`);
  }

  /** The heading of a panel of the frustration dashboard, found by its title. */
  frustrationPanelHeading(title: string): Locator {
    return this.frustrationDashboardSlot.getByTestId(panelHeadingTestId(title));
  }

  /** The heading of a panel of a dashboard the frustration panels were saved as. */
  savedDashboardPanelHeading(title: string): Locator {
    return this.page.getByTestId(panelHeadingTestId(title));
  }

  /** A panel of the frustration dashboard, with its heading and content, found by its title. */
  frustrationPanel(title: string): Locator {
    return this.frustrationDashboardSlot
      .getByTestId('embeddablePanel')
      .filter({ has: this.page.getByTestId(panelHeadingTestId(title)) });
  }

  /** The button that collapses or expands a section of the frustration dashboard. */
  frustrationSectionToggle(sectionId: string): Locator {
    return this.frustrationDashboardSlot.getByTestId(`kbnGridSectionTitle-${sectionId}`);
  }

  /** The metric of a metric panel of the frustration dashboard, found by its title. */
  frustrationMetric(title: string): Locator {
    return this.frustrationPanel(title).getByTestId('mtrVis');
  }

  /** The "Open sessions" link of an element's row in the Frustration panel. */
  frustrationSessionsLink(selector: string): Locator {
    return this.page.getByTestId(`digitalExperienceOverviewFrustrationSessionsLink-${selector}`);
  }

  sessionRow(sessionId: string): Locator {
    return this.page.getByTestId(`digitalExperienceSessionRow-${sessionId}`);
  }

  sessionLink(sessionId: string): Locator {
    return this.sessionRow(sessionId).getByTestId('digitalExperienceSessionLink');
  }

  /** A KPI tile of the Sessions list, which lists the sessions it counts when selected. */
  sessionsKpi(id: 'total' | 'jsErrors' | 'failedRequests' | 'frustration'): Locator {
    return this.page.getByTestId(`digitalExperienceSessionsKpi-${id}`);
  }

  /** Shows or hides a column of the Sessions list through its column selector. */
  async toggleSessionsColumn(columnId: string): Promise<void> {
    await this.sessionsColumnSelector.click();
    await this.page.getByTestId(`digitalExperienceColumnSelectorOption-${columnId}`).click();
    await this.page.keyboard.press('Escape');
  }

  /** Narrows the sessions to one value of a facet, e.g. `('browser', 'Firefox')`. */
  async selectSessionsFacet(
    facet: 'browser' | 'os' | 'country' | 'entryPage',
    value: string
  ): Promise<void> {
    const testSubj = `digitalExperienceSessionsFacet-${facet}`;
    await this.page.getByTestId(testSubj).click();
    await this.page.getByTestId(`${testSubj}Option-${value}`).click();
    await this.page.keyboard.press('Escape');
  }

  async gotoSessionsPage(pageNumber: number): Promise<void> {
    await this.page.getByTestId(`pagination-button-${pageNumber - 1}`).click();
  }

  breadcrumbLink(name: string): Locator {
    return this.breadcrumbs.getByRole('link', { name });
  }
}
