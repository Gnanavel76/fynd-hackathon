import { pool } from "../../db/index.js";
import type { InventoryItem, InventoryListResponse } from "./inventory.types.js";

export async function getInventory(): Promise<InventoryListResponse> {
  const result = await pool.query<{
    id: string;
    name: string;
    description: string | null;
    available_quantity: number;
    reserved_quantity: string | number;
    created_at: Date;
    updated_at: Date;
  }>(`
    SELECT p.id, p.name, p.description, p.quantity AS available_quantity,
      COALESCE(
        SUM(oi.quantity) FILTER (WHERE o.status = 'ACTIVE'),
        0
      ) AS reserved_quantity,
      p.created_at, p.updated_at
    FROM products p
    LEFT JOIN order_items oi ON oi.product_id = p.id
    LEFT JOIN orders o ON o.id = oi.order_id
    GROUP BY p.id
    ORDER BY p.name ASC
  `);

  const items: InventoryItem[] = result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    availableQuantity: row.available_quantity,
    reservedQuantity: Number(row.reserved_quantity),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));

  return { items, total: items.length };
}

export async function getInventoryById(id: string): Promise<InventoryItem | null> {
  const result = await pool.query<{
    id: string;
    name: string;
    description: string | null;
    available_quantity: number;
    reserved_quantity: string | number;
    created_at: Date;
    updated_at: Date;
  }>(
    `
      SELECT p.id, p.name, p.description, p.quantity AS available_quantity,
        COALESCE(
          SUM(oi.quantity) FILTER (WHERE o.status = 'ACTIVE'),
          0
        ) AS reserved_quantity,
        p.created_at, p.updated_at
      FROM products p
      LEFT JOIN order_items oi ON oi.product_id = p.id
      LEFT JOIN orders o ON o.id = oi.order_id
      WHERE p.id = $1
      GROUP BY p.id
    `,
    [id],
  );

  const row = result.rows[0];
  if (!row) return null;

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    availableQuantity: row.available_quantity,
    reservedQuantity: Number(row.reserved_quantity),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
