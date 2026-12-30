---
navigation_title: Testing
description: Testing guidelines for Content List listings.
---

# Testing [content-list-testing]

## Guidelines

- **Test IDs:** use `CONTENT_LIST_TEST_SUBJECTS` from `@kbn/content-list-common` instead of hard-coded strings. It has no React or EUI dependencies, so Jest and Scout tests can both import it.
- **Jest:** the providers share one React Query client, so cached results carry over between tests. Call `contentListQueryClient.clear()` from `@kbn/content-list-provider` in `afterEach`.
- **Jest:** with `ContentListProvider`, set `dataSource.debounceMs: 0` in tests that type into the search box, so `findItems` runs without waiting 300 ms.
- **Scout:** compose `ContentListWrapper` from `@kbn/scout` in your page object. It provides locators and helpers for search, sort, tag filters, item links, and bulk delete; your page object owns navigation.
