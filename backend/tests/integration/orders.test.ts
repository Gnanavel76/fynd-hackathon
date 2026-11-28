import { beforeEach, afterEach, describe, it, expect } from "vitest";
import request from "supertest";

import app from "../../src/app.js";
import { pool, seedProducts, cleanupTestData, testRunId, type TestProduct } from "../helpers/database.js";

let products: TestProduct[] = [];

beforeEach(async () => {
  products = await seedProducts();
});

afterEach(async () => {
  await cleanupTestData(products);
});

describe("Order API", () => {
  it("lists orders with their items", async () => {
    const productTwo = products[1];
    const created = await request(app)
      .post("/api/orders")
      .set("Idempotency-Key", `${testRunId}-list-test`)
      .send({
        items: [{ productId: productTwo.id, quantity: 2 }],
      });

    expect(created.status).toBe(201);

    const response = await request(app).get("/api/orders");

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.total).toBe(response.body.data.length);
    expect(response.body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: created.body.data.id,
          status: "ACTIVE",
          items: [
            expect.objectContaining({
              productId: productTwo.id,
              name: productTwo.name,
              quantity: 2,
            }),
          ],
        }),
      ]),
    );
  });

  it("releases stock only once when an order is cancelled repeatedly", async () => {
    const productTwo = products[1];
    const created = await request(app)
      .post("/api/orders")
      .set("Idempotency-Key", `${testRunId}-cancel-test`)
      .send({
        items: [{ productId: productTwo.id, quantity: 2 }],
      });

    expect(created.status).toBe(201);

    const orderId = created.body.data.id;

    // First cancellation.
    const firstCancel = await request(app).post(`/api/orders/${orderId}/cancel`);

    expect(firstCancel.status).toBe(200);

    // Repeated cancellation.
    const secondCancel = await request(app).post(`/api/orders/${orderId}/cancel`);

    expect(secondCancel.status).toBe(200);

    // Stock should be restored exactly once.
    const product = await pool.query("SELECT quantity FROM products WHERE id = $1", [productTwo.id]);

    expect(Number(product.rows[0].quantity)).toBe(productTwo.quantity);

    // Verify order status.
    const order = await pool.query("SELECT status FROM orders WHERE id = $1", [orderId]);

    expect(order.rows[0].status).toBe("CANCELLED");
  });

  it("rejects reuse of an idempotency key with a different payload", async () => {
    const productTwo = products[1];
    const first = await request(app)
      .post("/api/orders")
      .set("Idempotency-Key", `${testRunId}-conflict-test`)
      .send({
        items: [{ productId: productTwo.id, quantity: 1 }],
      });

    expect(first.status).toBe(201);

    const second = await request(app)
      .post("/api/orders")
      .set("Idempotency-Key", `${testRunId}-conflict-test`)
      .send({
        items: [{ productId: productTwo.id, quantity: 2 }],
      });

    expect(second.status).toBe(409);

    // Only one order should exist.
    const orders = await pool.query("SELECT id FROM orders WHERE idempotency_key = $1", [
      `${testRunId}-conflict-test`,
    ]);

    expect(orders.rowCount).toBe(1);

    // Only the original quantity should be deducted.
    const product = await pool.query("SELECT quantity FROM products WHERE id = $1", [productTwo.id]);

    expect(Number(product.rows[0].quantity)).toBe(productTwo.quantity - 1);

    const orderItems = await pool.query("SELECT quantity FROM order_items WHERE order_id = $1", [
      first.body.data.id,
    ]);

    expect(orderItems.rowCount).toBe(1);
    expect(Number(orderItems.rows[0].quantity)).toBe(1);
  });
});
