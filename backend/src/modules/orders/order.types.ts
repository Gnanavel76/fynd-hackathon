export type OrderStatus = "ACTIVE" | "CANCELLED";

export interface CreateOrderItemInput {
  productId: string;
  quantity: number;
}

export interface CreateOrderInput {
  items: CreateOrderItemInput[];
}

export interface OrderItem {
  id: string;
  orderId: string;
  productId: string;
  name: string;
  quantity: number;
}

export interface Order {
  id: string;
  idempotencyKey: string;
  status: OrderStatus;
  items: OrderItem[];
  createdAt: Date;
  cancelledAt: Date | null;
}

export interface CreateOrderResult {
  order: Order;
  replayed: boolean;
}
