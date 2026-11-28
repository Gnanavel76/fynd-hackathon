import { pool } from "../../src/db/index.js";

export const testRunId = `test-${crypto.randomUUID()}`;

export interface TestProduct {
  id: string;
  name: string;
  quantity: number;
}

export async function seedProducts(): Promise<TestProduct[]> {
  const result = await pool.query(
    `
      INSERT INTO products (name, description, quantity)
      VALUES
        ($1, $2, 1),
        ($3, $4, 5),
        ($5, $6, 0)
      RETURNING id, name, quantity
    `,
    [
      `${testRunId}-Product One`,
      "Test product one",
      `${testRunId}-Product Two`,
      "Test product two",
      `${testRunId}-Product Three`,
      "Test product three",
    ],
  );

  const productNames = ["Product One", "Product Two", "Product Three"];
  return productNames.map((productName) => {
    const product = result.rows.find(({ name }) => name === `${testRunId}-${productName}`);
    if (!product) {
      throw new Error(`Failed to seed ${productName}`);
    }
    return product;
  });
}

export async function cleanupTestData(products: TestProduct[]) {
  if (products.length === 0) return;

  const productIds = products.map((product) => product.id);

  await pool.query(`DELETE FROM order_items WHERE product_id = ANY($1::bigint[])`, [productIds]);

  await pool.query(
    `
      DELETE FROM orders
      WHERE id NOT IN (
        SELECT DISTINCT order_id FROM order_items
      )
      AND id IN (
        SELECT id FROM orders
        WHERE idempotency_key LIKE $1
      )
    `,
    [`${testRunId}%`],
  );

  await pool.query(`DELETE FROM products WHERE id = ANY($1::bigint[])`, [productIds]);
}

export { pool };
