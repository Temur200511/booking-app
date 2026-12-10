# API Documentation - Salon Booking System

**Base URL (production):** `https://booking-app-fps3.onrender.com/api`
**Base URL (local):** `http://localhost:5000/api`

All request and response bodies are JSON (`Content-Type: application/json`).

## Authentication

- Log in with `POST /api/auth/login`. The server returns a **JWT in an httpOnly cookie** named `token`
  (`HttpOnly; Secure; SameSite=Strict`, valid for 2 hours).
- The browser sends the cookie automatically with every request to the same site. No `Authorization` header is needed.
- Protected endpoints return `401` if the cookie is missing, invalid or expired, and `403` if the user is logged in but does not have permission (e.g. a customer calling an admin endpoint).

**Access levels used below:** Public (no login) · User (any logged-in user) · Owner (the user who made the booking, or an admin) · Admin

## Error format

```json
{ "error": "Human-readable message" }
```

Validation errors (`400`) list each invalid field:

```json
{ "errors": [ { "field": "email", "message": "A valid email is required" } ] }
```

## Status codes

| Code | Meaning in this API |
|---|---|
| 200 OK | Request succeeded |
| 201 Created | Resource created |
| 204 No Content | Resource deleted (no body) |
| 304 Not Modified | Browser's cached copy is still valid (ETag matched) |
| 400 Bad Request | Invalid input or business rule broken (e.g. outside opening hours) |
| 401 Unauthorized | Not logged in, wrong credentials, or session expired |
| 403 Forbidden | Logged in, but not allowed (admin only) |
| 404 Not Found | Resource does not exist (or belongs to another user) |
| 409 Conflict | Duplicate (email, service name) or time slot already booked |
| 429 Too Many Requests | Rate limit exceeded |
| 500 Internal Server Error | Unexpected server error (details are logged, not returned) |

## Rate limits (per client IP)

| Scope | Limit |
|---|---|
| All `/api` requests | 300 per 15 minutes |
| `POST /api/auth/login` | 10 **failed** attempts per 15 minutes |
| `POST /api/auth/register` | 10 per hour |

---

## Health

### `GET /api/health` - Public

Returns `200` `{ "status": "ok" }`.

---

## Auth

### `POST /api/auth/register` - Public

Creates a **customer** account (the role is always `customer`; it is never taken from the request).

| Field | Rules |
|---|---|
| `full_name` | required, 2-100 characters |
| `email` | required, valid email, max 255 (stored lower-case) |
| `password` | required, 8-72 characters, at least one letter and one number |
| `phone` | optional, 7-20 digits/spaces/dashes, optional leading `+` |

Request:

```json
{ "full_name": "Ali Valiyev", "email": "ali@example.com", "password": "Password123", "phone": "+998 90 123 45 67" }
```

Responses:
- **201** `{ "user": { "id": 7, "full_name": "Ali Valiyev", "email": "ali@example.com", "phone": "+998 90 123 45 67", "role": "customer", "created_at": "..." } }`
- **400** validation errors · **409** email already registered · **429** rate limit

### `POST /api/auth/login` - Public

Request:

```json
{ "email": "ali@example.com", "password": "Password123" }
```

Responses:
- **200** `{ "user": { "id": 7, "full_name": "Ali Valiyev", "email": "ali@example.com", "role": "customer" } }` plus the header
  `Set-Cookie: token=<JWT>; Max-Age=7200; Path=/; HttpOnly; Secure; SameSite=Strict`
- **400** validation errors
- **401** `Invalid email or password` (the same message for an unknown email and a wrong password)
- **429** too many failed attempts

### `POST /api/auth/logout` - Public

Clears the cookie. **200** `{ "message": "Logged out" }`

### `GET /api/auth/me` - User

- **200** `{ "user": { "id", "full_name", "email", "phone", "role", "created_at" } }`
- **401** not logged in

---

## Services

Service object:

```json
{ "id": 1, "name": "Haircut", "description": "Classic haircut", "duration_minutes": 30, "price": "80000.00", "is_active": true }
```

`price` is returned as a string to keep exact decimal values (PostgreSQL `NUMERIC`).

| Method | Path | Access | Description | Responses |
|---|---|---|---|---|
| GET | `/api/services` | Public | Active services | 200 |
| GET | `/api/services/:id` | Public | One active service | 200, 400, 404 |
| GET | `/api/services/admin/all` | Admin | All services incl. inactive | 200, 401, 403 |
| POST | `/api/services` | Admin | Create a service | 201, 400, 401, 403, 409 (name exists) |
| PUT | `/api/services/:id` | Admin | Update a service | 200, 400, 401, 403, 404, 409 |
| DELETE | `/api/services/:id` | Admin | Delete a service | 204, 401, 403, 404, 409 (has appointments: deactivate instead) |

Body for POST / PUT:

| Field | Rules |
|---|---|
| `name` | required, 2-100 characters, unique |
| `description` | optional, max 500 characters |
| `duration_minutes` | required, integer 5-480 |
| `price` | required, number 0-100,000,000 (UZS) |
| `is_active` | optional, `true`/`false` (default `true`; on PUT, omitted = unchanged) |

---

## Staff

Staff object (includes the services they provide):

```json
{
  "id": 1, "full_name": "Aziz Karimov", "specialty": "Senior barber", "is_active": true,
  "services": [ { "id": 1, "name": "Haircut" }, { "id": 2, "name": "Beard trim" } ]
}
```

| Method | Path | Access | Description | Responses |
|---|---|---|---|---|
| GET | `/api/staff` | Public | Active staff; optional `?service_id=1` returns only staff who provide that service | 200, 400 |
| GET | `/api/staff/:id` | Public | One active staff member | 200, 400, 404 |
| GET | `/api/staff/admin/all` | Admin | All staff incl. inactive | 200, 401, 403 |
| POST | `/api/staff` | Admin | Create a staff member and link services (one transaction) | 201, 400 (invalid service id), 401, 403 |
| PUT | `/api/staff/:id` | Admin | Update; if `service_ids` is sent, it replaces the linked services | 200, 400, 401, 403, 404 |
| DELETE | `/api/staff/:id` | Admin | Delete a staff member | 204, 401, 403, 404, 409 (has appointments) |

Body for POST / PUT:

| Field | Rules |
|---|---|
| `full_name` | required, 2-100 characters |
| `specialty` | optional, max 100 characters |
| `is_active` | optional, `true`/`false` |
| `service_ids` | optional, array of service ids, e.g. `[1, 4]` |

---

## Appointments

Appointment object:

```json
{
  "id": 12, "start_time": "2026-12-15T05:00:00.000Z", "end_time": "2026-12-15T05:30:00.000Z",
  "status": "booked", "price_at_booking": "80000.00", "notes": "First visit", "created_at": "...",
  "user_id": 7, "customer_name": "Ali Valiyev", "customer_email": "ali@example.com",
  "staff_id": 1, "staff_name": "Aziz Karimov",
  "service_id": 1, "service_name": "Haircut", "duration_minutes": 30
}
```

Times are stored and returned in UTC (`Z`). `05:00Z` = 10:00 in Tashkent (UTC+5).
Statuses: `booked`, `confirmed`, `completed`, `cancelled`. Only `booked` and `confirmed` count as **active**.

**Business rules (enforced by the server):**
- The service must be active and provided by the chosen (active) staff member.
- The start time must be in the future.
- The whole appointment must be between **09:00 and 20:00 Tashkent time** on one day.
- `end_time` and `price_at_booking` are calculated by the server from the service; the client never sends them.
- A staff member cannot have two overlapping active appointments. This is enforced by a PostgreSQL exclusion constraint and returned as `409`.

| Method | Path | Access | Description | Responses |
|---|---|---|---|---|
| GET | `/api/appointments/availability?staff_id=1&service_id=1&date=2026-12-15` | Public | Free start times (every 30 min) | 200, 400 |
| GET | `/api/appointments` | User | Customers: own appointments. Admin: all | 200, 401 |
| GET | `/api/appointments/:id` | Owner | One appointment | 200, 400, 401, 404 |
| POST | `/api/appointments` | User | Book an appointment | 201, 400, 401, 409 |
| PUT | `/api/appointments/:id` | Owner | Reschedule (new time, optionally new staff) | 200, 400, 401, 404, 409 |
| PATCH | `/api/appointments/:id/cancel` | Owner | Cancel | 200, 401, 404, 409 (not active) |
| PATCH | `/api/appointments/:id/status` | Admin | Change status | 200, 400, 401, 403, 404, 409 |
| DELETE | `/api/appointments/:id` | Admin | Delete permanently | 204, 401, 403, 404 |

Requests for another user's appointment return **404** (not 403), so appointment ids cannot be probed.

### Availability response

```json
{
  "date": "2026-12-15", "staff_id": 1, "service_id": 1, "duration_minutes": 30,
  "slots": [
    { "start": "2026-12-15T04:00:00.000Z", "label": "09:00" },
    { "start": "2026-12-15T04:30:00.000Z", "label": "09:30" }
  ]
}
```

### Book: `POST /api/appointments`

```json
{ "service_id": 1, "staff_id": 1, "start_time": "2026-12-15T10:00:00+05:00", "notes": "optional, max 500" }
```

- **201** appointment object
- **400** e.g. `Start time must be in the future`, `Appointment must be between 09:00 and 20:00 (Tashkent time)`, `This staff member does not provide this service`
- **409** `This time slot is already booked. Please choose another time.`

### Reschedule: `PUT /api/appointments/:id`

```json
{ "start_time": "2026-12-15T14:00:00+05:00", "staff_id": 2, "notes": "optional" }
```

`staff_id` and `notes` are optional. Same rules and errors as booking; **409** also if the appointment is cancelled or completed.

### Change status: `PATCH /api/appointments/:id/status` (Admin)

```json
{ "status": "confirmed" }
```
