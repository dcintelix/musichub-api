# API overview

The API is mounted under `/api/v1`.

## Authentication endpoints

- `POST /api/v1/auth/register`
- `POST /api/v1/auth/login`
- `POST /api/v1/auth/verify-email`
- `POST /api/v1/auth/refresh`
- `GET /api/v1/auth/me`

## Activation and membership

Users may sign in after email verification and finish onboarding before activation. Completing
onboarding activates the account for free. Marketplace routes remain subject to the configured trial
or membership access rules. Existing active accounts retain grandfathered access.

New-account access order:

1. Register and verify the six-digit email code. Unverified accounts cannot use authenticated API routes.
2. Sign in, select an account type, and complete onboarding.
3. Completing onboarding activates the account without an activation payment.
4. If the administrator has enabled a free trial, activation starts the account-type-specific trial
   and grants only its configured features. After it expires, an active monthly membership is
   required when subscriptions are enabled.

The activation endpoint can be used to activate a completed account without payment. Activation fee
settings no longer restrict access. With trials disabled, an activated user must purchase a
membership before accessing subscription-protected features.

User routes:

- `GET /api/v1/membership/status` — current account, trial, subscription, plan and activation status.
- `POST /api/v1/membership/activation` — activates the completed account without a payment request.
- `POST /api/v1/membership/subscriptions` with `{ "planId": "...", "method": "MTN" | "Airtel", "phoneNumber": "..." }`.
- `POST /api/v1/membership/payments/:reference/verify` — re-checks a payment with the provider.
- `GET /api/v1/membership/payments` — caller's payment history.
- `POST /api/v1/membership/webhook` — provider webhook; compares `verif-hash` and independently verifies its transaction.

Administrator routes (admin or super admin):

- `GET /api/v1/membership/admin/overview`
- `GET /api/v1/membership/admin/settings` and `PATCH /api/v1/membership/admin/settings` — per-account trial, reminders,
  subscription price/duration, grace period, feature access and plan settings.
- `GET /api/v1/membership/admin/payments?q=:term&status=:status`
- `GET /api/v1/membership/admin/users?q=:term`
- `GET /api/v1/membership/admin/users/:userId`
- `POST /api/v1/membership/admin/users/:userId/actions` with an audited action, required reason, and
  optional membership duration.

All payment amounts and account type are resolved by the backend. A successful response from the
provider or a browser redirect does not activate access; the transaction must match its stored
reference, user, purpose, exact amount and currency after independent verification. Configure
`FLW_SECRET_KEY`, `FLW_SECRET_HASH`, `FLW_BASE_URL`, `FLW_REDIRECT_URL`, and `FLW_CURRENCY` in the
backend environment only. The Rwanda charge flow uses RWF and requires the appropriate mobile-money
channels to be enabled in the provider account. Each charge includes the required unique `order_id`;
the provider may return its authorization redirect in top-level `meta.authorization` without a
`data` object. See [Flutterwave's Rwanda Mobile Money API](https://developer.flutterwave.com/api/charge/rwanda-mobile-money).
The customer completes any PIN or one-time-code challenge on the secure payment/mobile-network
authorization screen; Rwanda Music Hub must never collect or store those credentials. A payment stays
pending until the server independently verifies the provider transaction (or a signed webhook is
independently verified). A user must authorize each charge; automatic renewal is not implemented.

## User endpoints

- `GET /api/v1/users/me/preferences`
- `PATCH /api/v1/users/me/preferences`
- `GET /api/v1/users/me/following`
- `GET /api/v1/users/me/followers`
- `POST /api/v1/users/:userId/follow`
- `DELETE /api/v1/users/:userId/follow`
- `GET /api/v1/users/me/saved-opportunities`
- `POST /api/v1/users/me/saved-opportunities/:opportunityId`
- `DELETE /api/v1/users/me/saved-opportunities/:opportunityId`

Follow endpoints are limited to active users with public musician profiles. Saved opportunity endpoints are scoped to the authenticated user.

## Profiles endpoints

- `GET /api/v1/profiles?search=:term` (public musician discovery; public profiles only)
- `GET /api/v1/profiles/discovery` (public filtered discovery; supports `search`, `instrumentId`, `professionId`, `genreId`, `location`, `bookingPreference`, `skillLevel`, `verified`, `cursor`, and `limit`; returns `{ items, nextCursor, hasMore }`)
- `GET /api/v1/profiles/me`
- `POST /api/v1/profiles`
- `PATCH /api/v1/profiles/me`
- `GET /api/v1/profiles/me/availability`
- `PUT /api/v1/profiles/me/availability`
- `POST /api/v1/profiles/me/professions`
- `DELETE /api/v1/profiles/me/professions/:professionId`
- `POST /api/v1/profiles/me/instruments`
- `DELETE /api/v1/profiles/me/instruments/:instrumentId`
- `POST /api/v1/profiles/me/genres`
- `DELETE /api/v1/profiles/me/genres/:genreId`

## Posts and communities

- `GET /api/v1/posts/feed`
- `POST /api/v1/posts`
- `POST /api/v1/posts/:postId/reactions`
- `DELETE /api/v1/posts/:postId/reactions`
- `GET /api/v1/posts/:postId/comments`
- `POST /api/v1/posts/:postId/comments`
- `POST /api/v1/posts/:postId/report`
- `POST /api/v1/posts/:postId/poll/votes` with `{ "optionId": "..." }`
- `GET /api/v1/communities`
- `GET /api/v1/communities/:communityId`
- `POST /api/v1/communities/:communityId/join`
- `POST /api/v1/communities/:communityId/leave`

## Storage endpoints

- `POST /api/v1/uploads` (authenticated multipart form: `file`, optional `category`, optional `visibility`; backend streams the upload to R2)
- `POST /api/v1/uploads/presign`
- `POST /api/v1/uploads/complete`
- `DELETE /api/v1/uploads/:mediaId`

The web client uses the multipart endpoint (15 MB maximum; JPEG, PNG, WebP, MP3, MP4, or PDF) so R2 credentials and storage access remain on the backend; the browser does not upload directly to R2. Set `STORAGE_PROVIDER=cloudflare_r2` and provide `CF_ACCOUNT_ID`, `CF_ACCESS_KEY`, `CF_SECRET_KEY`, `CF_R2_BUCKET`, `CF_R2_REGION`, and `CF_R2_ENDPOINT` in the backend environment. Set `CF_R2_PUBLIC_URL` to the bucket's public URL or custom-domain base URL only when public media links are needed. The older `R2_*` variable names remain supported as fallbacks. Private assets are stored without a public URL, and the upload response includes the persisted media asset.

## Messaging endpoints

- `GET /api/v1/messaging/conversations`
- `POST /api/v1/messaging/conversations`
- `GET /api/v1/messaging/conversations/:conversationId`
- `GET /api/v1/messaging/conversations/:conversationId/messages`
- `POST /api/v1/messaging/conversations/:conversationId/messages`
- `PATCH /api/v1/messaging/conversations/:conversationId/read`
- `GET /api/v1/notifications`
- `GET /api/v1/notifications/unread-count`
- `PATCH /api/v1/notifications/:notificationId/read`
- `PATCH /api/v1/notifications/read-all`

## Groups and opportunities

- `GET /api/v1/groups`
- `GET /api/v1/groups/:groupId`
- `GET /api/v1/groups/:groupId/members`
- `POST /api/v1/groups`
- `POST /api/v1/groups/:groupId/join`
- `POST /api/v1/groups/:groupId/leave`
- `PATCH /api/v1/groups/:groupId`
- `DELETE /api/v1/groups/:groupId`
- `GET /api/v1/opportunities`
- `GET /api/v1/opportunities/:opportunityId`
- `GET /api/v1/opportunities/mine` (authenticated; opportunities managed by the caller)
- `GET /api/v1/opportunities/manage/:opportunityId` (authenticated; owner/organization manager only)
- `GET /api/v1/opportunities/pending-review` (admin or super admin)
- `GET /api/v1/opportunities/:opportunityId/applications/me`
- `POST /api/v1/opportunities/:opportunityId/applications` with optional `{ "coverLetter": "..." }`
- `DELETE /api/v1/opportunities/:opportunityId/applications/me` (withdraw a pending application)
- `GET /api/v1/opportunities/:opportunityId/applications` (organizer only)
- `PATCH /api/v1/opportunities/:opportunityId/applications/:applicationId` with `{ "status": "Accepted" | "Rejected" }` (organizer only)
- `POST /api/v1/opportunities` (supports category, gospel/secular type, visibility, musician count, skill/role/instrument/genre requirements, and payment arrangement)
- `POST /api/v1/opportunities/:opportunityId/submit` (owner/organization manager; submits a draft or rejected listing)
- `PATCH /api/v1/opportunities/:opportunityId/review` with `{ "status": "Approved" | "Rejected", "notes?": "..." }` (admin or super admin)
- `PATCH /api/v1/opportunities/:opportunityId`
- `DELETE /api/v1/opportunities/:opportunityId`

Group joining is immediate; group owners are added as members when they create a group. Opportunity applications are unique per applicant and opportunity. Applicants can withdraw pending applications and reapply; organizers can review pending applications.

Opportunity categories, music type (`Gospel`, `Secular`, or `Both`), role/instrument/genre requirements, experience level, musician count, payment arrangement, requirements, and visibility are persisted with each listing. Public discovery and applications include only public, open opportunities. New unverified publishers are queued for admin review; approved personal publishers and verified organizations may publish immediately. Drafts remain private until submitted. The migration also moves previously open listings from unverified publishers into the review queue. Each admin decision is recorded in moderation history and notifies the organizer.

Socket.IO uses the default namespace. Authenticate the handshake with an access token using either
`Authorization: Bearer <token>` or `{ auth: { token: '<token>' } }`. The server validates conversation
membership before joining a room or sending/read-receipt updates.

Client events:

- `join-room` — `{ conversationId }`
- `leave-room` — `{ conversationId }`
- `send-message` — `{ conversationId, type?, content }`
- `typing` / `stop-typing` — `{ conversationId }`
- `messages-delivered` — `{ conversationId, messageIds }`, sent after receiving `new-message`
- `mark-read` — `{ conversationId }`

Server events include `new-message`, `message-sent`, `messages-delivered`, `messages-read`,
`typing`, `presence-update`, and `notification:new`. Message delivery and read receipts are tracked
per recipient; a sender should use the receipt records included with message responses to render status.

## Health endpoint

- `GET /api/v1/health`

Swagger is available at `/docs`.
