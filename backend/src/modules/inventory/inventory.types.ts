export interface InventoryItem {
  id: string;
  name: string;
  description: string | null;
  availableQuantity: number;
  reservedQuantity: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface InventoryListResponse {
  items: InventoryItem[];
  total: number;
}
