import { beforeEach, afterEach, describe, it, expect } from "vitest";
import { seedProducts, cleanupTestData, testRunId, type TestProduct } from "../helpers/database.js";
import request from "supertest";

import app from "../../src/app.js";

let products: TestProduct[] = [];

beforeEach(async () => {
  products = await seedProducts();
});

afterEach(async () => {
  await cleanupTestData(products);
});

describe("Inventory API", () => {
  it("returns all products with available and reserved quantities", async () => {
    const [productOne, productTwo, productThree] = products;
    const response = await request(app).get("/api/inventory");

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);

    expect(response.body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: productOne.id,
          name: productOne.name,
          availableQuantity: productOne.quantity,
          reservedQuantity: 0,
        }),
        expect.objectContaining({
          id: productTwo.id,
          name: productTwo.name,
          availableQuantity: productTwo.quantity,
          reservedQuantity: 0,
        }),
        expect.objectContaining({
          id: productThree.id,
          name: productThree.name,
          availableQuantity: productThree.quantity,
          reservedQuantity: 0,
        }),
      ]),
    );
  });

  it("returns an inventory item by product ID", async () => {
    const productTwo = products[1];
    const response = await request(app).get(`/api/inventory/${productTwo.id}`);

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);

    expect(response.body.data).toEqual(
      expect.objectContaining({
        id: productTwo.id,
        name: productTwo.name,
        availableQuantity: productTwo.quantity,
        reservedQuantity: 0,
      }),
    );
  });

  it("returns 404 when the product does not exist", async () => {
    const response = await request(app).get("/api/inventory/999");

    expect(response.status).toBe(404);
    expect(response.body.success).toBe(false);
  });

  it("reflects reserved quantities after an order is created", async () => {
    const productTwo = products[1];
    const order = await request(app)
      .post("/api/orders")
      .set("Idempotency-Key", `${testRunId}-inventory-reservation-test`)
      .send({
        items: [{ productId: productTwo.id, quantity: 2 }],
      });

    expect(order.status).toBe(201);

    const response = await request(app).get(`/api/inventory/${productTwo.id}`);

    expect(response.status).toBe(200);

    expect(response.body.data).toEqual(
      expect.objectContaining({
        id: productTwo.id,
        availableQuantity: productTwo.quantity - 2,
        reservedQuantity: 2,
      }),
    );
  });

  it("reflects inventory correctly after an order is cancelled", async () => {
    const productTwo = products[1];
    const order = await request(app)
      .post("/api/orders")
      .set("Idempotency-Key", `${testRunId}-inventory-cancellation-test`)
      .send({
        items: [{ productId: productTwo.id, quantity: 2 }],
      });

    expect(order.status).toBe(201);

    const orderId = order.body.data.id;

    await request(app).post(`/api/orders/${orderId}/cancel`).expect(200);

    const response = await request(app).get(`/api/inventory/${productTwo.id}`);

    expect(response.status).toBe(200);

    expect(response.body.data).toEqual(
      expect.objectContaining({
        id: productTwo.id,
        availableQuantity: productTwo.quantity,
        reservedQuantity: 0,
      }),
    );
  });
});
