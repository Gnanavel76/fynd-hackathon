import { apiFetch, type ApiResponse } from "./index"

export type OrderStatus = "ACTIVE" | "CANCELLED"

export interface OrderItem {
  id: string
  productId: string
  name: string
  quantity: number
}

export interface Order {
  id: string
  idempotencyKey: string
  status: OrderStatus
  items: OrderItem[]
  createdAt: string
  cancelledAt: string | null
}

export interface CreateOrderRequest {
  idempotencyKey: string
  items: { productId: string; quantity: number }[]
}

export interface OrdersResponse {
  success: boolean
  data: Order[]
  total: number
}

export interface ApiFieldError {
  productId: string
  error: string
}

export async function fetchOrders(): Promise<OrdersResponse> {
  let response: ApiResponse<OrdersResponse>
  try {
    response = await apiFetch<OrdersResponse>("/api/orders")
  } catch {
    throw new Error("Failed to fetch orders")
  }
  return response.data
}

export async function fetchOrder(orderId: string): Promise<Order> {
  let response: ApiResponse<{ success: boolean; data: Order }>
  try {
    response = await apiFetch<{ success: boolean; data: Order }>(
      `/api/orders/${encodeURIComponent(orderId)}`
    )
  } catch {
    throw new Error("Failed to fetch order details")
  }

  return response.data.data
}

export async function createOrder({
  items,
  idempotencyKey,
}: CreateOrderRequest): Promise<ApiResponse<Order>> {
  let response: ApiResponse<{ success: boolean; data: Order }>
  try {
    response = await apiFetch<{ success: boolean; data: Order }>(
      "/api/orders",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ items }),
      }
    )
  } catch (error) {
    if (!(error instanceof Response) || !("data" in error)) {
      throw error
    }

    const apiError = (
      error.data as {
        error?: {
          message?: string
          fields?: ApiFieldError[]
          errors?: { error: string }[]
        }
      }
    ).error
    const message = apiError?.message || `Request failed (${error.status}).`
    const details = [
      ...new Set(apiError?.errors?.map((detail) => detail.error) ?? []),
    ]

    throw Object.assign(new Error(message), {
      details,
      fields: apiError?.fields ?? [],
      status: error.status,
    })
  }

  return Object.assign(response, {
    data: response.data.data,
  })
}

export async function cancelOrder(orderId: string): Promise<Order> {
  let response: ApiResponse<{ success: boolean; data: Order }>
  try {
    response = await apiFetch<{ success: boolean; data: Order }>(
      `/api/orders/${encodeURIComponent(orderId)}/cancel`,
      { method: "POST" }
    )
  } catch {
    throw new Error("Failed to cancel the order")
  }

  return response.data.data
}
