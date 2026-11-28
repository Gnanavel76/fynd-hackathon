import request from "supertest";
import { beforeEach, afterEach, describe, it, expect } from "vitest";
import app from "../../src/app.js";
import { pool, seedProducts, cleanupTestData, testRunId, type TestProduct } from "../helpers/database.js";

let products: TestProduct[] = [];

beforeEach(async () => {
  products = await seedProducts();
});

afterEach(async () => {
  await cleanupTestData(products);
});

describe("Order concurrency", () => {
  it("allows only one buyer to reserve the last unit", async () => {
    const productOne = products[0];
    const [response1, response2] = await Promise.all([
      request(app)
        .post("/api/orders")
        .set("Idempotency-Key", `${testRunId}-buyer-1`)
        .send({
          items: [{ productId: productOne.id, quantity: 1 }],
        }),

      request(app)
        .post("/api/orders")
        .set("Idempotency-Key", `${testRunId}-buyer-2`)
        .send({
          items: [{ productId: productOne.id, quantity: 1 }],
        }),
    ]);

    const responses = [response1, response2];

    expect(responses.filter((r) => r.status === 201)).toHaveLength(1);

    expect(responses.filter((r) => r.status === 409)).toHaveLength(1);

    // Only one unit should have been reserved.
    const productResult = await pool.query("SELECT quantity FROM products WHERE id = $1", [productOne.id]);

    expect(Number(productResult.rows[0].quantity)).toBe(productOne.quantity - 1);

    // Only one order should have been created.
    const orderResult = await pool.query(
      "SELECT COUNT(*)::int AS count FROM orders WHERE idempotency_key LIKE $1",
      [`${testRunId}-buyer-%`],
    );

    expect(orderResult.rows[0].count).toBe(1);

    // Only one order item should exist for the product.
    const itemResult = await pool.query("SELECT COUNT(*)::int AS count FROM order_items WHERE product_id = $1", [productOne.id]);

    expect(itemResult.rows[0].count).toBe(1);
  });

  it("returns the same order for concurrent retries with the same key and payload", async () => {
    const productTwo = products[1];
    const makeRequest = () =>
      request(app)
        .post("/api/orders")
        .set("Idempotency-Key", `${testRunId}-same-request-key`)
        .send({
          items: [{ productId: productTwo.id, quantity: 2 }],
        });

    const responses = await Promise.all([makeRequest(), makeRequest(), makeRequest()]);

    // The initial request returns 201; replays return 200.
    expect(responses.every((r) => [200, 201].includes(r.status))).toBe(true);

    const orderIds = responses.map((r) => String(r.body.data.id));

    // Every request must return the same order.
    expect(new Set(orderIds).size).toBe(1);

    const orderResult = await pool.query("SELECT COUNT(*)::int AS count FROM orders WHERE idempotency_key = $1", [
      `${testRunId}-same-request-key`,
    ]);

    expect(orderResult.rows[0].count).toBe(1);

    const itemResult = await pool.query("SELECT quantity FROM order_items WHERE order_id = $1", [orderIds[0]]);

    expect(itemResult.rows).toHaveLength(1);
    expect(Number(itemResult.rows[0].quantity)).toBe(2);

    // Product Two started with 5 units. Only 2 should be reserved.
    const productResult = await pool.query("SELECT quantity FROM products WHERE id = $1", [productTwo.id]);

    expect(Number(productResult.rows[0].quantity)).toBe(productTwo.quantity - 2);
  });

  it("does not partially reserve items when one item is unavailable", async () => {
    const [, productTwo, productThree] = products;
    const response = await request(app)
      .post("/api/orders")
      .set("Idempotency-Key", `${testRunId}-multi-item-order`)
      .send({
        items: [
          { productId: productTwo.id, quantity: 2 },
          { productId: productThree.id, quantity: 1 },
        ],
      });

    // Product Three has zero available stock.
    expect(response.status).toBe(409);

    // No order should have been created.
    const orderResult = await pool.query("SELECT COUNT(*)::int AS count FROM orders WHERE idempotency_key = $1", [
      `${testRunId}-multi-item-order`,
    ]);

    expect(orderResult.rows[0].count).toBe(0);

    // No order items should have been inserted.
    const itemResult = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE o.idempotency_key = $1`,
      [`${testRunId}-multi-item-order`],
    );

    expect(itemResult.rows[0].count).toBe(0);

    // Neither product's inventory should have changed.
    const productsResult = await pool.query(
      `SELECT id, quantity
       FROM products
       WHERE id IN ($1, $2)
       ORDER BY id`,
      [productTwo.id, productThree.id],
    );

    expect(productsResult.rows).toHaveLength(2);
    expect(Number(productsResult.rows[0].quantity)).toBe(productTwo.quantity);
    expect(Number(productsResult.rows[1].quantity)).toBe(productThree.quantity);
  });

  it("reserves every item in a successful multi-item order", async () => {
    const [productOne, productTwo] = products;
    const response = await request(app)
      .post("/api/orders")
      .set("Idempotency-Key", `${testRunId}-successful-multi-item-order`)
      .send({
        items: [
          { productId: productOne.id, quantity: 1 },
          { productId: productTwo.id, quantity: 2 },
        ],
      });

    expect(response.status).toBe(201);

    const orderResult = await pool.query("SELECT COUNT(*)::int AS count FROM orders WHERE idempotency_key = $1", [
      `${testRunId}-successful-multi-item-order`,
    ]);

    expect(orderResult.rows[0].count).toBe(1);

    const itemResult = await pool.query(
      `SELECT product_id, quantity
       FROM order_items
       WHERE order_id = $1
       ORDER BY product_id`,
      [response.body.data.id],
    );

    expect(itemResult.rows).toHaveLength(2);
    expect(itemResult.rows.map((row) => [Number(row.product_id), Number(row.quantity)])).toEqual([
      [Number(productOne.id), 1],
      [Number(productTwo.id), 2],
    ]);

    const productsResult = await pool.query(
      `SELECT id, quantity
       FROM products
       WHERE id IN ($1, $2)
       ORDER BY id`,
      [productOne.id, productTwo.id],
    );

    expect(productsResult.rows.map((row) => [Number(row.id), Number(row.quantity)])).toEqual([
      [Number(productOne.id), productOne.quantity - 1],
      [Number(productTwo.id), productTwo.quantity - 2],
    ]);
  });
});
