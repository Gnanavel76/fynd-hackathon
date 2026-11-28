# Order and Inventory Reservation Service

A transactional order and inventory reservation service that prevents overselling, handles concurrent requests, supports idempotent order creation, and ensures safe order cancellation.

### Demo

https://github.com/user-attachments/assets/defbf378-8372-47a5-90ca-a9679108c2aa



## 1. How to run the app?

### Option A: Run with Docker

**Prerequisites**

- Docker Desktop
- Docker Compose

**1. Start the application**

Run from the project root:

```bash
docker compose down -v --remove-orphans
docker compose up --build -d
```

**2. Run automated tests**

```bash
docker compose exec backend npm test
```

**Application URLs**

- Frontend: http://localhost:5173
- Backend: http://localhost:8000

### Option B: Run without Docker

**Prerequisites**

- Node.js 22+
- PostgreSQL 17+
- npm

**1. Create the database**

Create a PostgreSQL database named `fynd`.

**2. Configure the backend**

Update the database url in `backend/.env`:

```env
DATABASE_URL=postgres://your_username:your_password@localhost:5432/fynd
```

Update the credentials and connection details according to your PostgreSQL configuration.

**3. Initialize the database**

Run from the project root:

```bash
psql -U postgres -d fynd -f backend/src/db/schema.sql
psql -U postgres -d fynd -f backend/src/db/seed.sql
```

**4. Start the backend**

```bash
cd backend
npm install
npm run dev
```

**5. Start the frontend**

Open another terminal:

```bash
cd frontend
npm install
npm run dev
```

**6. Run automated tests**

```bash
cd backend
npm test
```

## 2. Database Schema

The application uses PostgreSQL with three tables.

### Entity Relationship

```text
products (One) ───────── (Many) order_items (Many) ───────── (One) orders
```

### Tables

| Table         | Description                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------------- |
| `products`    | Stores product information and available inventory quantity.                                      |
| `orders`      | Stores orders, idempotency keys, payload hashes, and order status.                                |
| `order_items` | Stores products and quantities reserved for each order, including a snapshot of the product name. |

### Schema

**products**

| Column      | Type         | Description                         |
| ----------- | ------------ | ----------------------------------- |
| id          | BIGINT       | Primary key                         |
| name        | VARCHAR(255) | Product name                        |
| description | TEXT         | Product description                 |
| quantity    | INTEGER      | Available stock; cannot be negative |
| created_at  | TIMESTAMPTZ  | Creation timestamp                  |
| updated_at  | TIMESTAMPTZ  | Last update timestamp               |

**orders**

| Column          | Type         | Description                        |
| --------------- | ------------ | ---------------------------------- |
| id              | BIGINT       | Primary key                        |
| idempotency_key | VARCHAR(255) | Unique request identifier          |
| payload_hash    | VARCHAR(64)  | Hash of normalized request payload |
| status          | VARCHAR(20)  | ACTIVE or CANCELLED                |
| cancelled_at    | TIMESTAMPTZ  | Cancellation timestamp             |
| created_at      | TIMESTAMPTZ  | Creation timestamp                 |
| updated_at      | TIMESTAMPTZ  | Last update timestamp              |

**order_items**

| Column     | Type         | Description                      |
| ---------- | ------------ | -------------------------------- |
| id         | BIGINT       | Primary key                      |
| order_id   | BIGINT       | Foreign key referencing orders   |
| product_id | BIGINT       | Foreign key referencing products |
| name       | VARCHAR(255) | Product name snapshot            |
| quantity   | INTEGER      | Reserved quantity                |
| created_at | TIMESTAMPTZ  | Creation timestamp               |
| updated_at | TIMESTAMPTZ  | Last update timestamp            |

## 3. API Reference

Base URL: `http://localhost:8000/api`

| Method | Endpoint             | Description                                                                    |
| ------ | -------------------- | ------------------------------------------------------------------------------ |
| POST   | `/orders`            | Creates an order and reserves inventory. Requires an `Idempotency-Key` header. |
| GET    | `/orders/:id`        | Retrieves order details, status, and reserved items.                           |
| POST   | `/orders/:id/cancel` | Cancels an active order and releases its reserved stock.                       |
| GET    | `/inventory`         | Retrieves all products with available and reserved quantities.                 |
| GET    | `/inventory/:id`     | Retrieves inventory details for a specific product.                            |

### Create Order Example

```http
POST /api/orders
Content-Type: application/json
Idempotency-Key: order-001
```

```json
{
  "items": [
    {
      "productId": "1",
      "quantity": 1
    }
  ]
}
```

### Response Status Codes

| Status | Description                                              |
| ------ | -------------------------------------------------------- |
| 200    | Successful retrieval, cancellation, or idempotent replay |
| 201    | Order successfully created                               |
| 400    | Invalid request                                          |
| 404    | Order or product not found                               |
| 409    | Insufficient inventory or idempotency key conflict       |

## 4. Application Screenshots

### 4.1 Inventory Page

Displays the available product inventory, including available quantities and reserved quantities. Operators can search and inspect inventory levels to understand current stock availability.

![Inventory Page](screenshots/inventory.png)

### 4.2 Orders Page

Allows operators to look up orders and inspect their details, including order status, and quantities. Operators can also cancel active orders and release their reserved inventory.

![Orders Page](screenshots/orders.png)

### 4.3 Simulator Page

Provides a live interface for running concurrency and data-integrity checks against the API:

> Note: This screen is just added to simulate the scenarios specified in the hackathon.

- **Last-unit race:** Two requests with different idempotency keys compete for the final available unit.
- **Overlapping retry:** Concurrent requests with the same key and payload create or replay one order without duplicate reservation.
- **Changed retry payload:** Reusing an idempotency key with different items or quantities is rejected.
- **All-or-nothing reservation:** A multi-item request with insufficient stock leaves every product unchanged.
- **Repeated cancellation:** Cancelling the same active order twice releases reserved stock exactly once.

Operators can run an individual check or start **Run all checks**. Each check uses a fresh idempotency key, verifies API responses and inventory state, and restores successful test reservations when it finishes. The **Run evidence** panel shows the pass/fail summary, assertions, affected order records, and inventory snapshots for the selected check.

![Simulator Page](screenshots/simulator.png)

## 5. Automated Tests

### When running the app using Docker

From the project root, start the application and then run the backend test suite inside the backend container:

```bash
docker compose exec backend npm test
```

### When running the app locally

With PostgreSQL running and the backend configured with `backend/.env`, run the tests from the backend directory:

```bash
cd backend
npm test
```

![Automated Test Cases](screenshots/test-cases.png)

The tests cover:

1. Concurrent requests competing for the last available unit.
2. Concurrent retries using the same idempotency key and payload.
3. Failed multi-item reservations without partial stock updates.
4. Successful multi-item reservations.
5. Inventory updates and order cancellation behaviour.

## 6. Concurrency and Data Integrity

- **Database transactions:** Order creation and inventory updates execute atomically inside `BEING ... COMMIT/ROLLBACK`.
- **Row-level locking:** `SELECT ... FOR UPDATE` prevents concurrent requests from overselling the same product.
- **Consistent lock ordering:** Product rows are locked in ascending ID order to reduce deadlock risk.
- **Idempotency:** A unique database constraint on the idempotency key prevents duplicate orders. Payload hashes detect conflicting reuse.
- **Safe cancellation:** Order locking and status checks ensure reserved quantities are released only once.
