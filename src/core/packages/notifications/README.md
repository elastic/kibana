# Notifications

A toast can queue before there's a place to render it. [NotificationsService](browser-internal/src/notifications_service.ts) creates the toast API during setup and uses it to report UI Settings update failures. At start it mounts the screen reader announcer and the global toast list. On stop it unmounts both and unsubscribes from settings errors.

## Why a queued toast might not appear immediately

[ToastsService](browser-internal/src/toasts/toasts_service.tsx) passes the queue through the [coordinator](browser-internal/src/notification_coordinator.ts). While another participant holds the lock, the coordinator buffers toast updates. Once delivered, [matching toasts](browser-internal/src/toasts/deduplicate_toasts.tsx) can share one row and a count. A new toast in an existing group can still trigger an [announcement](browser-internal/src/toasts/use_toast_announcements.ts).

## Where to make a change

The [plugin contract](browser/README.md) and [Core implementation](browser-internal/README.md) live in separate packages because the UI depends on Rendering. For a toast change, compare the [API and mocks](browser/src/toasts) with the [implementation and tests](browser-internal/src/toasts). Feedback, tours and screen reader announcements follow the same directory structure.
