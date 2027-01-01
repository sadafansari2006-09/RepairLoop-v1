# RepairLoop — REST API Reference

Base URL: `VITE_API_BASE_URL` (default `http://localhost:5000` in dev)  
Authentication: `Authorization: Bearer <supabase_access_token>`

All error responses follow a consistent envelope:
```json
{ "success": false, "message": "Human-readable error", "code": "ERROR_CODE" }
```

## Health & Connectivity
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Server health + integration status (`razorpayTestMode`, `aiAssistant`) |
| `GET` | `/api/test-supabase` | Public | Safe DB connectivity ping (returns no user data) |

## Profiles & Repairer Discovery
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/profiles/me` | Required | Fetch authenticated user profile (+ `repairerProfile` for repairers) |
| `PATCH` | `/api/profiles/me` | Required | Update name, phone, location, bio, avatar URL, coordinates |
| `GET` | `/api/repairers` | Public | Search repairers (`q`, `category`, `minRating`, `lat`, `lng`, `maxDistanceKm`, `page`, `limit`) |
| `GET` | `/api/repairers/:id` | Public | Single public repairer profile + recent customer reviews |
| `PUT` | `/api/repairers/me` | Repairer | Create/update workshop profile, specializations, categories, radius, coordinates |

## Items
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/items` | Required | Owner's items with `q`, `category`, `status`, pagination |
| `GET` | `/api/items/:id` | Owner | Item details, photo gallery, and related repair requests |
| `POST` | `/api/items` | Required | Create item + optional `images[]` gallery metadata |
| `PATCH` | `/api/items/:id` | Owner | Update item fields |
| `DELETE` | `/api/items/:id` | Owner | Delete item (blocked with `409 ACTIVE_JOB_EXISTS` if active job exists) |
| `POST` | `/api/items/:id/images` | Owner | Attach uploaded Storage image metadata (max 8) |
| `DELETE` | `/api/items/:id/images/:imageId` | Owner | Remove image record & delete from Storage |

## Repair Requests
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/repair-requests` | Owner | List customer's requests with filters & quotation counts |
| `GET` | `/api/repair-requests/available` | Repairer | Browse open/quoted requests (no private owner email/phone) |
| `GET` | `/api/repair-requests/:id` | Owner / Repairer | Request details, item, authorized quotations, job, status history, review |
| `POST` | `/api/repair-requests` | Owner | Publish request for owned item (prevents duplicate active request) |
| `PATCH` | `/api/repair-requests/:id` | Owner | Update draft/open request |
| `POST` | `/api/repair-requests/:id/cancel` | Owner | Cancel eligible request & notify pending repairers |

## Quotations (Estimates)
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/estimates` | Repairer | Submit quotation (blocks self-quotes & duplicate active quotes with `409`) |
| `GET` | `/api/estimates/mine` | Repairer | List repairer's own submitted quotations |
| `PATCH` | `/api/estimates/:id/reject` | Owner | Decline a single pending quotation |
| `DELETE` | `/api/estimates/:id` | Repairer | Withdraw own pending quotation |

## Repair Jobs & Lifecycle
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/repair-jobs` | Owner | Accept quotation atomically via `accept_estimate` RPC (creates job, rejects others, opens chat, notifies) |
| `GET` | `/api/repairer/jobs` | Repairer | Repairer's assigned jobs |
| `GET` | `/api/repairer/jobs/:id` | Repairer | Job details, item, accepted quotation, status history |
| `PATCH` | `/api/repairer/jobs/:id/status` | Repairer | Transition job status (`assigned → in_progress → ready_for_delivery → completed`) |
| `POST` | `/api/repair-jobs/:id/confirm-completion` | Owner | Customer confirms completion |

## Messaging & Notifications
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/conversations` | Required | List authorized conversations with unread counts |
| `POST` | `/api/conversations/for-job/:jobId` | Participant | Get or create conversation for a repair job |
| `GET` | `/api/conversations/:id/messages` | Participant | Fetch conversation messages |
| `POST` | `/api/conversations/:id/messages` | Participant | Send message + trigger recipient notification |
| `POST` | `/api/conversations/:id/read` | Participant | Mark conversation read |
| `GET` | `/api/notifications` | Required | Fetch user's notifications & unread count |
| `PATCH` | `/api/notifications/:id/read` | Owner | Mark one notification read |
| `PATCH` | `/api/notifications/read-all` | Owner | Mark all read |

## Payments (Razorpay Test Mode ONLY)
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/payments/config` | Public | Safe public status (`configured`, `mode: "test"`, test `keyId`) |
| `GET` | `/api/payments` | Participant | Transaction history |
| `POST` | `/api/payments/orders` | Owner | Create test order using trusted DB amount (refuses `rzp_live_*` keys!) |
| `POST` | `/api/payments/verify` | Owner | Verify HMAC-SHA256 signature with `timingSafeEqual` |
| `POST` | `/api/payments/:id/status` | Owner | Mark cancelled/failed checkout |

## Reviews, Analytics & Optional AI
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/repairers/:id/reviews` | Public | Repairer reviews & calculated average rating |
| `POST` | `/api/reviews` | Owner | Submit 1–5 star review for completed job (one per job, no self-review) |
| `GET` | `/api/analytics/sustainability` | Required | Real DB analytics (`rangeDays=0\|30\|90\|365`) + methodology |
| `GET` | `/api/ai/status` | Public | Whether `AI_API_KEY` is configured |
| `POST` | `/api/ai/diagnose` | Required | Rate-limited preliminary AI triage (returns `503 CONFIG_MISSING` if unset) |
