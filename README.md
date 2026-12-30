# EMS Suite API

[![CI](https://github.com/1999Anjali1/employee-management-backend/actions/workflows/ci.yml/badge.svg)](https://github.com/1999Anjali1/employee-management-backend/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

The API behind [EMS Suite](https://github.com/1999Anjali1/employee-management-frontend): employees, leave approvals, document expiry, an audit log and an HR assistant.

**Node.js, Express 5, PostgreSQL, Zod.** Tested against a real PostgreSQL database in GitHub Actions.

**[Open the live demo](https://employee-management-frontend-ivory-ten.vercel.app)** or read the [API reference](docs/API.md).

## How a request travels

```mermaid
flowchart LR
    A[Angular app] --> R[routes<br/>check the input and the role]
    A -->|question| AI[assistant]
    AI -->|as the signed-in user| S
    R --> S[services<br/>business rules]
    S --> D[(PostgreSQL)]
    S -->|same transaction| L[(audit log)]
```

The screens and the assistant use the same services, so a rule is written once and cannot be avoided.

## Tables

```mermaid
erDiagram
    employees ||--o{ employees : manages
    employees |o--o| users : "signs in as"
    employees ||--o{ leave_requests : asks
    leave_types ||--o{ leave_requests : "is of type"
    users |o--o{ leave_requests : decides
    employees ||--o{ documents : has
    users |o--o{ audit_logs : causes
```

## Design decisions

**Permissions**
- Accounts come from HR through a one-time link. There is no public registration.
- One function, `visible()`, decides which fields of an employee a person may see. Salary goes only to HR and to that employee.
- The user is loaded from the database on every request, so archiving someone or changing a role works at once.

**Leave**
- Friday and Saturday do not count. Leave cannot overlap, start in the past or go over the balance.
- Two managers deciding the same request at once: a row lock makes the second one wait, and then they are told it was already decided.
- Two requests sent at once cannot spend the same days, because the employee row is locked while the balance is checked.
- Nobody can decide their own leave, not even HR.
- Colleagues see that someone is away, but not that they are sick.

**Personal data**
- Only the last four characters of a QID or passport number are stored.
- Employees are archived, not deleted. The audit log is saved in the same transaction as the change, and it never contains salary amounts.

**The assistant**
- It calls tools that run as the signed-in user, through the same services as the screens. It cannot see more than that person can.
- Tools that change something only return a proposal. The user confirms it, and the app sends a normal request.
- Salary figures are never sent to the AI provider. The server writes that answer itself.
- Names, job titles, leave dates and document expiry dates can be sent to the provider when a question needs them.
- Without an AI key, or when the provider is down, simple rules answer the common questions.
- The model is a setting. Version 1 used a model name in the code, and it stopped working when the provider retired that model.

## Run it locally

```bash
docker compose up -d       # PostgreSQL
cp .env.example .env
npm install
npm run dev                # http://localhost:3000, creates the tables and demo data
```

With `DEMO_MODE=true` you can sign in as `admin@example.com`, `manager@example.com` or `employee@example.com`. The password is `demo12345`. All people are invented.

| Command | What it does |
|---|---|
| `npm test` | Runs the API tests. Needs an empty database called `ems_test` |
| `npm run make-admin -- hr@company.com "Name"` | Creates the first HR account and prints a link to choose a password |
| `npm run seed -- --reset` | **Deletes everything** and creates the demo data again |

## Structure

```
src/
  routes/       addresses, input checks, roles
  services/     business rules and SQL
  ai/           assistant: tools, model loop, rules without AI
  db/           migrations, demo data
  middleware/   session, errors
test/           API tests
docs/           API reference
```

## Deploy

1. Create an **empty** PostgreSQL database. Demo data is only added to an empty database.
2. Set `NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`, `CLIENT_URL`, `DEMO_MODE` and `TRUST_PROXY_HOPS=1`. Add `AI_API_KEY` for the AI model. All settings are in [.env.example](.env.example).
3. Build with `npm ci` and start with `npm start`. Tables are created on the first start.

A version 1 database upgrades in place and keeps its data. Old accounts become plain employees, so run `make-admin` once.
