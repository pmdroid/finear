# LinUI coverage

Finear is the local GraphQL backend for [LinUI](https://github.com/pmdroid/linui). This note records the gap between LinUI's Linear surface and Finear before this change, what the change added, and how to run the server.

Schema names were checked against two copies of Linear's public schema:

- Pinned contract executed by Finear: `@linear/sdk@97.1.0`, upstream commit `6f99687aa115c8d82528231d7ec1ca48124f92a0`, file `contracts/upstream.graphql`.
- Current public schema: [linear/linear `master` `packages/sdk/src/schema.graphql`](https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql), fetched while this change was written.

The argument and field names LinUI listed (`notifications`, `inboxNotifications`, `notificationUpdate`, `notificationArchive`, `notificationUnarchive`, `notificationMarkReadAll`, `notificationMarkUnreadAll`, `notificationSnoozeAll`, `notificationUnsnoozeAll`, `IssueNotification`, `ProjectNotification`, `commentCreate`, issue attachments) match in both copies. Master has since dropped the internal notification fields the pinned schema still requires (`actorAvatarColor`, `groupingKey`, `inboxUrl`, `subtitle`, `title`, and the other `[Internal]` fields). Finear still returns those fields because it executes the pinned schema. Clients written against current master can ignore them.

## Gap before this change

| Surface | Status | What already worked |
| --- | --- | --- |
| `viewer`, `teams`, `projects` | Supported | Fixture workspace, public team `ENG`, project create/read, cursor pagination |
| Issue detail except attachments | Supported | `identifier`, `title`, markdown `description`, `state`, `priority`, `labels`, `assignee`, `project`, `team`, `comments` (`body`, `user`, `parent`, `children`, `createdAt`), `relations` |
| `commentCreate` replies | Supported | `parentId` must belong to the same issue |
| Issue attachments | Missing | `Issue.attachments` was in the schema and failed when selected |
| `notifications` | Missing | No table, query, or seed data |
| `inboxNotifications` | Missing | Same |
| `IssueNotification` / `ProjectNotification` | Missing | Types existed only in the pinned schema |
| `notificationUpdate` (`readAt`) | Missing | |
| `notificationMarkReadAll` / `notificationMarkUnreadAll` | Missing | Both mutations exist in the pinned schema |
| `notificationSnoozeAll` / `notificationUnsnoozeAll` | Missing | |
| `notificationArchive` / `notificationUnarchive` | Missing | |
| OAuth2 PKCE | Partial | Authorize, token (`authorization_code` + `code_verifier`, `refresh_token` rotation, 30-minute replay), revoke, and Bearer GraphQL were implemented. Access tokens lasted 24 hours. Refresh tokens lasted 90 days instead of Linear's 30 days |
| Rate-limit headers | Missing | |

## What this change implements

| Surface | Status now | Behavior |
| --- | --- | --- |
| `notifications` | Supported | Recipient's notifications. `first` / `after` / `last` / `before`, `pageInfo`, `orderBy` `createdAt` or `updatedAt`, `includeArchived` (default false), and the existing filter comparators on `id`, `type`, `createdAt`, `updatedAt`, `archivedAt` |
| `inboxNotifications` | Partial | Active inbox only: not archived, and not snoozed until a future `snoozedUntilAt`. `unreadOnly` keeps stacks that still have an unread member. One node per `groupingKey` (the newest matching member), ordered newest first. `first` / `after` / `pageInfo` |
| `notificationsUnreadCount` | Supported | Unread, not archived, not currently snoozed. Counts rows, not stacks |
| `IssueNotification` | Supported | `type`, `actor`, `comment`, `issue` (including `issue.project`, which is null when the issue has no project), `readAt`, `snoozedUntilAt`, `archivedAt`, `createdAt`, plus the other pinned fields |
| `ProjectNotification` | Supported | `project`, plus the shared notification fields. No project-update or document body |
| `notificationUpdate` | Supported | `readAt` and `snoozedUntilAt`, including null to clear. Non-null `initiativeUpdateId` / `projectUpdateId` is rejected |
| Batch read, unread, snooze, unsnooze | Supported | `NotificationEntityInput` accepts exactly one of `id` (the whole `groupingKey`), `issueId`, or `projectId`. Archived rows are left alone. Other entity ids succeed with an empty list |
| `notificationArchive` / `notificationUnarchive` | Supported | One notification. Unsnoozing is separate, so a snoozed row can stay out of the inbox after unarchive |
| Issue attachments | Supported | `Issue.attachments` connection and `attachmentCreate`. Same URL on one issue updates the existing row. Seeded GitHub pull request on `ENG-1` |
| OAuth refresh lifetime | Supported | Refresh tokens expire 30 days after issuance (`oauthLifetimes.refresh`). Rotation still returns a new refresh token. Access tokens remain exactly 24 hours (`expires_in` 86400). Linear's sample body uses 86399 |
| Rate-limit headers | Partial | Every executed GraphQL response sends `X-RateLimit-Requests-Limit`, `X-RateLimit-Requests-Remaining`, `X-RateLimit-Requests-Reset`, `X-RateLimit-Complexity-Limit`, `X-RateLimit-Complexity-Remaining`, `X-RateLimit-Complexity-Reset`, and `X-Complexity`. Exceeding either budget returns HTTP 429 with `extensions.code` `RATELIMITED` and `Retry-After` |

API-key quotas match Linear's published defaults: 2,500 requests and 3,000,000 complexity points per hour. OAuth user and app actors use 5,000 requests and 2,000,000 complexity points. A single query whose estimate exceeds 10,000 returns HTTP 400 with `COMPLEXITY_LIMIT` and does not consume the hourly budget.

The complexity number is an approximation of Linear's published formula (object 1, scalar 0.1, connection page size). Fragment spreads are counted once at multiplier 1, so SDK operations that select through fragments score lower than Linear would. Use the request counter to test backoff.

## Seeded inbox

`bun run start` loads this fixture in the primary workspace. `FINEAR_INBOX=0` leaves the workspace empty, which is what the SDK example needs if it should create `ENG-1`. Reset restores whichever mode the process was started with.

| Record | Id | What it is |
| --- | --- | --- |
| Teammate | `10000000-0000-4000-8000-000000000010` | Second human, actor on the seeded notifications |
| Project Inbox | `10000000-0000-4000-8000-000000000101` | Started. Holds `ENG-1` |
| Project Mobile | `10000000-0000-4000-8000-000000000102` | Planned. Holds `ENG-3` and the project notification |
| Project Platform | `10000000-0000-4000-8000-000000000103` | Started. Holds `ENG-4` |
| `ENG-1` | `10000000-0000-4000-8000-000000000121` | "Review the login pull request". Markdown description, label `Review`, assignee Human 1, GitHub attachment |
| `ENG-2` | `10000000-0000-4000-8000-000000000122` | "Pager alert with no project". `issue.project` is null. Related to `ENG-1` |
| `ENG-3` | `10000000-0000-4000-8000-000000000123` | Mobile release notes. Read and archived notifications |
| `ENG-4` | `10000000-0000-4000-8000-000000000124` | Platform migration. Snoozed until `2027-11-16T00:00:00.000Z` |
| Root comment | `10000000-0000-4000-8000-000000000131` | Teammate's comment on `ENG-1` |
| Reply | `10000000-0000-4000-8000-000000000132` | Human 1's reply to that comment |
| Pull request | `https://github.com/acme/linui/pull/128` | Attachment title "Fix session refresh", `sourceType` `github` |

`source` is `{ "type": "github", "pullRequestId": "128" }`. `metadata` includes `url`, `number` (128), `repo` (`acme/linui`), `repoLogin`, `repoName`, `status` (`open`), `draft`, `reviewDecision` (`REVIEW_REQUIRED`), `userLogin`, `branch`, `targetBranch`, `reviews`, and `reviewers`.

The next issue created on `ENG` is `ENG-5`.

Inbox stacks, newest first, before any mutation: the read `ENG-3` status change, the Mobile membership, the `ENG-2` assignment, and the `ENG-1` mention (newer than the root comment in that group). `notifications` without `includeArchived` returns the six unarchived rows, including the snoozed one. `includeArchived: true` returns seven.

## Run Finear for LinUI

Use Bun 1.4.2.

```sh
bun install --frozen-lockfile
CONTROL_TOKEN=local-control-token bun run start
```

| | |
| --- | --- |
| Listen address | `http://127.0.0.1:4444/` (`HOST`, `PORT`; `PORT=0` picks a free port) |
| GraphQL | `POST http://127.0.0.1:4444/graphql` |
| Health | `GET http://127.0.0.1:4444/health` |
| Database | `finear.sqlite` (`DATABASE_PATH`) |

API keys are the raw `Authorization` value, not Bearer:

```http
Authorization: finear-fixture-primary-key
```

The secondary workspace key is `finear-fixture-secondary-key`. It does not see the inbox.

OAuth, configured separately from the SDK `apiUrl`:

| | |
| --- | --- |
| Authorize | `GET http://127.0.0.1:4444/oauth/authorize` |
| Token | `POST http://127.0.0.1:4444/oauth/token` (`application/x-www-form-urlencoded`) |
| Revoke | `POST http://127.0.0.1:4444/oauth/revoke` |

Public PKCE client `30000000-0000-4000-8000-000000000002` has no secret. Its callback is exactly `http://127.0.0.1:5555/callback`. Send `code_challenge` and `code_challenge_method` (`S256` or `plain`) on authorize, and `code_verifier` with `grant_type=authorization_code` on the token request. `client_id` alone is enough on refresh for a PKCE grant.

Confidential client `30000000-0000-4000-8000-000000000001`, secret `finear-fixture-oauth-secret`, same callback. Send the secret as form fields or HTTP Basic.

The local consent form picks the fixture human and workspace. Approve it in a browser, or submit the form fields the HTML page contains. `bun examples/oauth-client.ts` does that exchange and prints the viewer, not the tokens.

Send the access token as `Authorization: Bearer <access_token>`. It expires in 86400 seconds. Refresh with `grant_type=refresh_token`; the response rotates both tokens. The new refresh token lasts 30 days. Revoke with form field `token`.

SDK:

```ts
import { LinearClient } from "@linear/sdk";

const client = new LinearClient({
  apiUrl: "http://127.0.0.1:4444/graphql",
  apiKey: "finear-fixture-primary-key",
});
```

Reset the running server back to the fixture:

```sh
CONTROL_TOKEN=local-control-token bun run reset
```

Force a rate limit without sending 2,500 requests. The override lasts until the hour window ends or the server is reset:

```sh
curl -X POST http://127.0.0.1:4444/__test/rate-limit \
  -H "Authorization: Bearer local-control-token" \
  -H "Content-Type: application/json" \
  -d '{"requestsRemaining":0}'
```

`requestLimit` and `complexityLimit` replace the per-actor ceilings until reset. `FINEAR_RATE_LIMIT_REQUESTS` and `FINEAR_RATE_LIMIT_COMPLEXITY` do the same from the environment.

## Remainder

- `inboxNotifications` returns one representative per `groupingKey`. It does not build Linear's full stack payload or ordering.
- Only `IssueNotification` and `ProjectNotification` are stored. The schema still contains the other notification types (document, initiative, pull request, customer, and the rest) so the pinned SDK fragments validate.
- `notificationArchiveAll` is not implemented. Archive one id, or use the batch read/snooze mutations.
- Batch selection by initiative, project update, or OAuth client approval matches nothing.
- Notification subscription CRUD, category channel preferences, and `subscriptionType` filters are not implemented.
- `attachmentCreate` rejects `commentBody`, `commentBodyData`, `createAsUser`, `displayIconUrl`, and `iconUrl`. Update and delete mutations are not implemented.
- Attachment and notification mutations do not emit webhooks.
- Rate limits use a fixed one-hour window per user, not Linear's leaky bucket. Endpoint-specific `X-RateLimit-Endpoint-*` headers are not sent. Complexity under-counts fragment-heavy SDK queries.
- There is no pull-request review object beyond the GitHub attachment `url`, `source`, and `metadata`.
