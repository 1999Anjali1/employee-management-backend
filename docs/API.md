# API reference

Every address starts with `/api`. Data goes in and out as JSON, and dates look like `2027-01-31`.

**Session.** `POST /auth/login` sets an HttpOnly cookie. There is no token to store.

**Header.** Every request that changes something (POST, PUT, DELETE) needs `X-Requested-With: ems-suite`. A form on another website cannot add this header, so it cannot act in the user's name.

**Errors** always look like this. `fields` is only there when an input is wrong:

```json
{ "error": "Enter a valid email address.", "fields": { "email": "Enter a valid email address." } }
```

| Status | Meaning |
|---|---|
| 400 | An input is wrong, or a rule was broken |
| 401 | Not signed in |
| 403 | Signed in, but this role may not do it |
| 404 | Not found, or not visible to this person |
| 409 | It clashes with something that exists, for example an email that is already used |
| 429 | Too many requests |

**Lists** that have pages take `page` and `pageSize` (at most 100) and return `{ items, total, page, pageSize }`.

## Account

| Method | Address | Who | What it does |
|---|---|---|---|
| POST | `/auth/login` | Anyone | Sign in with `email` and `password` |
| POST | `/auth/logout` | Anyone | Sign out |
| GET | `/auth/me` | Signed in | The current user and role |
| POST | `/auth/forgot-password` | Anyone | Sends a link. The answer is the same for unknown emails |
| POST | `/auth/reset-password` | Anyone | Chooses a password with a one-time `token` |
| POST | `/auth/change-password` | Signed in | Changes it and signs out other devices |
| GET | `/auth/options` | Anyone | Tells the app whether to show the demo buttons |

## People

| Method | Address | Who | What it does |
|---|---|---|---|
| GET | `/employees` | Signed in | List. Filters: `q`, `department`, `status`, `sort`. Archived people are for HR only |
| GET | `/employees/:id` | Signed in | One person. Salary only for HR and that person |
| GET | `/employees/departments` | Signed in | Department names |
| GET | `/employees/salary-band` | HR | Range and median of a `department`, and `position` if given |
| GET | `/employees/export.csv` | HR | All active people as CSV |
| POST | `/employees` | HR | Add a person |
| PUT | `/employees/:id` | HR | Change a person |
| DELETE | `/employees/:id` | HR | Archive, not delete |
| POST | `/employees/:id/restore` | HR | Bring back an archived person |
| POST | `/employees/:id/account` | HR | Invite with a `role` |
| PUT | `/employees/:id/account` | HR | Change the role |

## Leave

| Method | Address | Who | What it does |
|---|---|---|---|
| GET | `/leave` | Signed in | `scope=mine` or `scope=team`. Filter: `status` |
| GET | `/leave/types` | Signed in | Leave types and days a year |
| GET | `/leave/balances` | Signed in | Your own balance for a `year` |
| GET | `/leave/calendar` | Signed in | Who is away between `from` and `to`, at most three months |
| POST | `/leave/preview` | Signed in | Checks a request without saving it |
| POST | `/leave` | Signed in | Requests leave: `type`, `start_date`, `end_date`, `reason` |
| POST | `/leave/:id/decision` | Manager, HR | `approve` true or false, and a `note` |
| POST | `/leave/:id/cancel` | Signed in | Cancels your own request |

## Documents, activity and home

| Method | Address | Who | What it does |
|---|---|---|---|
| GET | `/documents` | Signed in | Documents this person may see. Filters: `employee_id`, `within` (days) |
| POST | `/documents` | HR | Adds or renews a document. Only the last four characters of the number |
| DELETE | `/documents/:id` | HR | Removes a document |
| GET | `/audit` | HR | The activity log. Filter: `entity` |
| GET | `/dashboard` | Signed in | The numbers and lists on the home page |
| GET | `/health` | Anyone | Answers `ok` when the database answers |

## Assistant

| Method | Address | Who | What it does |
|---|---|---|---|
| POST | `/assistant/chat` | Signed in | Takes `messages`. May return a `proposal`, which the user confirms with a normal request |
| POST | `/assistant/resume` | HR | Reads a PDF resume (at most 5 MB) and returns values for the new employee form |
