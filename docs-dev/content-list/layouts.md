---
navigation_title: Page layouts
description: Compose Content List into Kibana routes, tabs, flyouts, and card layouts.
---

# Page layouts [content-list-layouts]

`ContentList` arranges the contents of a list region. Where the list renders decides which header to use:

| Where the list renders | Header |
| --- | --- |
| A top-level application route | [`AppHeader`](../chrome/app-header.md), before `KibanaContentListPage`. Put the list inside `KibanaContentListPage.Section`. |
| A flyout | `EuiFlyoutHeader`, with the list in `EuiFlyoutBody`. |
| A panel or a section of a page | The panel's or section's own title, such as an `EuiTitle`. Content List doesn't add one. |

## Full-page list

Give the section a translated `aria-label`, because the heading lives in `AppHeader`. See [App Header](../chrome/app-header.md) for tabs, the back link, and the app menu.

```tsx
import { AppHeader } from '@kbn/app-header';
import { KibanaContentListPage } from '@kbn/content-list-page';

<>
  <AppHeader title={reportsTitle} />
  <KibanaContentListPage>
    <KibanaContentListPage.Section aria-label={reportsTitle}>
      <ReportsList />
    </KibanaContentListPage.Section>
  </KibanaContentListPage>
</>;
```

## Tabbed listings

:::{storybook}
:id: kibana:content_management:content-list-layouts--tabbed-listing
:::

The app owns the active tab and its route. Pass tab navigation to `AppHeader` and render the selected list with `KibanaContentListPage.ActiveTab`.

```tsx
import { KibanaSectionErrorBoundary } from '@kbn/shared-ux-error-boundary';

<>
  <AppHeader title={reportsTitle} tabs={headerTabs} />
  <KibanaContentListPage>
    <KibanaContentListPage.Section aria-label={reportsTitle}>
      <KibanaSectionErrorBoundary key={activeTabId} sectionName={reportsTitle}>
        <KibanaContentListPage.ActiveTab tabs={tabs} activeTabId={activeTabId} />
      </KibanaSectionErrorBoundary>
    </KibanaContentListPage.Section>
  </KibanaContentListPage>
</>;
```

Give each tab `render` for content that's ready, or a stable `load` function for async setup. Errors go to the nearest error boundary; key it by the tab ID so switching tabs clears the error.

## Flyouts and embedded lists

:::{storybook}
:id: kibana:content_management:content-list-layouts--flyout-list
:::

In a flyout, put the title in `EuiFlyoutHeader` and the provider and `ContentList` in `EuiFlyoutBody`. Set `features.urlSync: false` so the flyout list does not write to the host route's URL.

```tsx
const features = { urlSync: false } as const;

<EuiFlyout onClose={closeFlyout} aria-labelledby={flyoutTitleId}>
  <EuiFlyoutHeader hasBorder>
    <EuiTitle size="m">
      <h2 id={flyoutTitleId}>{linkedReportsTitle}</h2>
    </EuiTitle>
  </EuiFlyoutHeader>
  <EuiFlyoutBody>
    <ContentListProvider
      id="linked-reports"
      labels={labels}
      dataSource={dataSource}
      features={features}
    >
      <ContentList>
        <ContentListToolbar />
        <ContentListTable title={linkedReportsTitle} />
        <ContentListFooter />
      </ContentList>
    </ContentListProvider>
  </EuiFlyoutBody>
</EuiFlyout>;
```

## Card layout

Set `responsiveBreakpoint` on `ContentListTable` to show cards below a breakpoint, or `true` for cards at every width. Cards suit summary columns such as a name with description; keep the table when users need selection, tags, stars, or row actions.
