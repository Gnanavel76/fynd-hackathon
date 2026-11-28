import type { PoolClient } from "pg";
import { pool } from "../../db/index.js";
import type { CreateOrderInput, CreateOrderResult, Order, OrderItem, OrderStatus } from "./order.types.js";
import { ApiError } from "../../utils/api-error.js";
import { hashPayload } from "../../utils/payload.util.js";

async function fetchOrder(client: PoolClient, orderId: string): Promise<Order> {
  const orderResult = await client.query<{
    id: string;
    idempotency_key: string;
    status: OrderStatus;
    created_at: Date;
    cancelled_at: Date | null;
  }>(
    `SELECT id, idempotency_key, status, created_at, cancelled_at
     FROM orders
     WHERE id = $1`,
    [orderId],
  );

  const orderRow = orderResult.rows[0];
  if (!orderRow) {
    throw new ApiError(404, "Order not found");
  }

  const itemsResult = await client.query<{
    id: string;
    order_id: string;
    product_id: string;
    name: string;
    quantity: number;
  }>(
    `SELECT oi.id, oi.order_id, oi.product_id, oi.name, oi.quantity
     FROM order_items oi
     JOIN products p ON p.id = oi.product_id
     WHERE oi.order_id = $1
     ORDER BY oi.order_id`,
    [orderId],
  );

  const items: OrderItem[] = itemsResult.rows.map((row) => ({
    id: row.id,
    orderId: row.order_id,
    productId: row.product_id,
    name: row.name,
    quantity: row.quantity,
  }));

  return {
    id: orderRow.id,
    idempotencyKey: orderRow.idempotency_key,
    status: orderRow.status,
    items,
    createdAt: orderRow.created_at,
    cancelledAt: orderRow.cancelled_at,
  };
}

export async function getOrders(): Promise<Order[]> {
  const ordersResult = await pool.query<{
    id: string;
    idempotency_key: string;
    status: OrderStatus;
    created_at: Date;
    cancelled_at: Date | null;
  }>(`
    SELECT id, idempotency_key, status, created_at, cancelled_at
    FROM orders
    ORDER BY created_at DESC, id DESC
  `);

  if (ordersResult.rows.length === 0) return [];

  const orderIds = ordersResult.rows.map((order) => order.id);
  const itemsResult = await pool.query<{
    id: string;
    order_id: string;
    product_id: string;
    name: string;
    quantity: number;
  }>(
    `SELECT id, order_id, product_id, name, quantity
     FROM order_items
     WHERE order_id = ANY($1::bigint[])
     ORDER BY order_id, id`,
    [orderIds],
  );
  const itemsByOrderId = new Map<string, OrderItem[]>();

  for (const row of itemsResult.rows) {
    const items = itemsByOrderId.get(row.order_id) ?? [];
    items.push({
      id: row.id,
      orderId: row.order_id,
      productId: row.product_id,
      name: row.name,
      quantity: row.quantity,
    });
    itemsByOrderId.set(row.order_id, items);
  }

  return ordersResult.rows.map((row) => ({
    id: row.id,
    idempotencyKey: row.idempotency_key,
    status: row.status,
    items: itemsByOrderId.get(row.id) ?? [],
    createdAt: row.created_at,
    cancelledAt: row.cancelled_at,
  }));
}

export async function createOrder(idempotencyKey: string, order: CreateOrderInput): Promise<CreateOrderResult> {
  const key = idempotencyKey.trim();
  if (!key) {
    throw new ApiError(400, "Invalid request");
  }

  if (!Array.isArray(order.items) || order.items.length === 0) {
    throw new ApiError(400, "At least one item is required");
  }

  const errors: { productId: string; error: string }[] = [];
  const productsById = new Map<string, number>();

  for (const { productId, quantity } of order.items) {
    if (typeof productId !== "string" || !productId.trim()) {
      errors.push({ productId, error: "Invalid product" });
      continue;
    }

    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      errors.push({ productId, error: "Invalid quantity" });
      continue;
    }

    const totalQuantity = (productsById.get(productId) ?? 0) + quantity;
    if (!Number.isSafeInteger(totalQuantity)) {
      errors.push({ productId, error: "Invalid quantity" });
      continue;
    }

    productsById.set(productId.trim(), totalQuantity);
  }

  if (errors.length > 0) {
    throw new ApiError(400, "Invalid request", { fields: errors });
  }

  const normalizedOrder: CreateOrderInput = {
    items: Array.from(productsById, ([productId, quantity]) => ({ productId, quantity })).sort((a, b) =>
      a.productId.localeCompare(b.productId),
    ),
  };

  const payloadHash = await hashPayload(normalizedOrder);
  const client = await pool.connect();
  let transactionStarted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO orders (idempotency_key, payload_hash)
       VALUES ($1, $2)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING id`,
      [key, payloadHash],
    );

    // A concurrent request with the same key may have committed while this
    // INSERT was waiting on the unique constraint.
    if (inserted.rowCount === 0) {
      const existingResult = await client.query<{ id: string; payload_hash: string }>(
        `SELECT id, payload_hash
         FROM orders
         WHERE idempotency_key = $1`,
        [key],
      );

      const existing = existingResult.rows[0];
      if (!existing) {
        throw new ApiError(500, "Internal server error");
      }

      if (existing.payload_hash !== payloadHash) {
        throw new ApiError(409, "This request key has already been used with a different order");
      }

      const createdOrder = await fetchOrder(client, existing.id);
      await client.query("COMMIT");
      transactionStarted = false;

      return { order: createdOrder, replayed: true };
    }

    const orderId = inserted.rows[0]!.id;
    const productIds = normalizedOrder.items.map((item) => item.productId);

    // Lock all requested products
    const productsResult = await client.query<{ id: string; name: string; quantity: number }>(
      `SELECT id, name, quantity
       FROM products
       WHERE id = ANY($1::bigint[])
       ORDER BY id
       FOR UPDATE`,
      [productIds],
    );

    const productsById = new Map(productsResult.rows.map((product) => [product.id, product]));

    const errors = [];
    for (const item of normalizedOrder.items) {
      const product = productsById.get(item.productId);
      if (!product) {
        errors.push({
          productId: item.productId,
          error: `Product not found`,
        });
      } else if (product.quantity < item.quantity) {
        errors.push({
          productId: item.productId,
          error: "Insufficient quantity",
        });
      }
    }

    if (errors.length > 0) {
      throw new ApiError(409, "Failed to order requested products", { fields: errors });
    }

    // All products are available
    for (const item of normalizedOrder.items) {
      const product = productsById.get(item.productId)!;

      await client.query(
        `INSERT INTO order_items (order_id, product_id, name, quantity)
         VALUES ($1, $2, $3, $4)`,
        [orderId, product.id, product.name, item.quantity],
      );

      await client.query(
        `UPDATE products
         SET quantity = quantity - $1, updated_at = NOW()
         WHERE id = $2`,
        [item.quantity, product.id],
      );
    }

    const createdOrder = await fetchOrder(client, orderId);
    await client.query("COMMIT");
    transactionStarted = false;
    return { order: createdOrder, replayed: false };
  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK").catch(() => {});
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function getOrderById(orderId: string): Promise<Order> {
  const client = await pool.connect();
  try {
    return await fetchOrder(client, orderId);
  } finally {
    client.release();
  }
}

export async function cancelOrder(orderId: string): Promise<Order> {
  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    // Lock the order row for update
    const orderResult = await client.query<{ id: string; status: OrderStatus }>(
      `SELECT id, status
       FROM orders
       WHERE id = $1
       FOR UPDATE`,
      [orderId],
    );

    const order = orderResult.rows[0];
    if (!order) {
      throw new ApiError(404, "Order not found.", 404);
    }

    // Return if the order is already cancelled.
    if (order.status === "CANCELLED") {
      const existingOrder = await fetchOrder(client, orderId);
      await client.query("COMMIT");
      transactionStarted = false;
      return existingOrder;
    }

    // Lock existing order items to prevent update or delete.
    const itemsResult = await client.query<{ product_id: string; quantity: number }>(
      `SELECT product_id, quantity
       FROM order_items
       WHERE order_id = $1
       ORDER BY product_id
       FOR UPDATE`,
      [orderId],
    );

    // Restore inventory
    if (itemsResult.rows.length > 0) {
      const expectedProducts = new Set(itemsResult.rows.map((item) => item.product_id)).size;

      const inventoryResult = await client.query(
        `UPDATE products p
         SET quantity = p.quantity + totals.quantity, updated_at = NOW()
         FROM (
           SELECT product_id, SUM(quantity)::integer AS quantity
           FROM order_items
           WHERE order_id = $1
           GROUP BY product_id
         ) AS totals
         WHERE p.id = totals.product_id
         RETURNING p.id`,
        [orderId],
      );

      if (inventoryResult.rowCount !== expectedProducts) {
        throw new ApiError(500, "Internal server error");
      }
    }

    // Update order status
    await client.query(
      `UPDATE orders
       SET status = 'CANCELLED', cancelled_at = NOW()
       WHERE id = $1`,
      [orderId],
    );

    // Fetch the cancelled order
    const cancelledOrder = await fetchOrder(client, orderId);

    // Commit the transaction
    await client.query("COMMIT");
    transactionStarted = false;

    return cancelledOrder;
  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK").catch(() => {});
    }
    throw error;
  } finally {
    client.release();
  }
}
