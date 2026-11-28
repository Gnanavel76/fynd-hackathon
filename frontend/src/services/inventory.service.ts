import { apiFetch, type ApiResponse } from "./index"

export interface InventoryItem {
  id: string
  name: string
  availableQuantity: number
  reservedQuantity: number
  updatedAt?: string
}

export interface InventoryResponse {
  success: boolean
  data: InventoryItem[]
  total: number
}

export async function fetchInventory(): Promise<InventoryResponse> {
  let response: ApiResponse<InventoryResponse>
  try {
    response = await apiFetch<InventoryResponse>("/api/inventory")
  } catch (error) {
    throw new Error(`Failed to fetch inventory`)
  }
  return response.data
}

export async function fetchInventoryItem(
  productId: string
): Promise<InventoryItem> {
  let response: ApiResponse<{ success: boolean; data: InventoryItem }>
  try {
    response = await apiFetch<{ success: boolean; data: InventoryItem }>(
      `/api/inventory/${encodeURIComponent(productId)}`
    )
  } catch (error) {
    throw new Error(`Failed to fetch inventory item`)
  }

  return response.data.data
}
