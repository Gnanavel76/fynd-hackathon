import { type SubmitEvent, useEffect, useMemo, useRef, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import toast from "react-hot-toast"
import {
  ClipboardList,
  Eye,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  clearStoredIdempotencyKey,
  createIdempotencyKey,
  getStoredIdempotencyKey,
  storeIdempotencyKey,
} from "@/lib/idempotency"
import { formatDate } from "@/lib/utils"
import {
  fetchInventory,
  type InventoryItem,
} from "@/services/inventory.service"
import {
  cancelOrder,
  createOrder,
  fetchOrder,
  fetchOrders,
  type ApiFieldError,
  type CreateOrderRequest,
  type Order,
} from "@/services/order.service"

interface DraftItem {
  productId: string
  quantity: string
}

interface CreateOrderError {
  message: string
  details: string[]
  fields: ApiFieldError[]
}

const EMPTY_ORDERS: Order[] = []
const EMPTY_PRODUCTS: InventoryItem[] = []
const ORDER_ATTEMPT_STORAGE_PREFIX = "fynd:order-attempt:"

function getOrderItemsPayload(draftItems: DraftItem[]) {
  const totals = new Map<string, number>()

  for (const [index, item] of draftItems.entries()) {
    const productId = item.productId.trim()
    const quantity = Number(item.quantity)

    if (!productId) {
      throw new Error(`Choose a product for item ${index + 1}.`)
    }

    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new Error(`Enter a valid quantity for item ${index + 1}.`)
    }

    const total = (totals.get(productId) ?? 0) + quantity
    if (!Number.isSafeInteger(total)) {
      throw new Error("The requested quantity is too large.")
    }
    totals.set(productId, total)
  }

  if (totals.size === 0) {
    throw new Error("Add at least one product to the order.")
  }

  const items = Array.from(totals, ([productId, quantity]) => ({
    productId,
    quantity,
  })).sort((a, b) => a.productId.localeCompare(b.productId))

  return items
}

export default function OrderPage() {
  const queryClient = useQueryClient()
  const [search, setSearch] = useState("")
  const [createOpen, setCreateOpen] = useState(false)
  const [createError, setCreateError] = useState<CreateOrderError | null>(null)
  const [draftItems, setDraftItems] = useState<DraftItem[]>([
    { productId: "", quantity: "1" },
  ])
  const [detailOrderId, setDetailOrderId] = useState<string | null>(null)
  const [cancelOrderTarget, setCancelOrderTarget] = useState<Order | null>(null)
  const createAttemptsRef = useRef(new Map<string, string>())
  const createInProgressRef = useRef(false)

  const { data, isPending, isError, error, isFetching, isRefetching, refetch } =
    useQuery({
      queryKey: ["orders"],
      queryFn: fetchOrders,
    })

  const inventoryQuery = useQuery({
    queryKey: ["inventory"],
    queryFn: fetchInventory,
    enabled: createOpen,
  })

  const detailQuery = useQuery({
    queryKey: ["orders", detailOrderId],
    queryFn: () => {
      if (!detailOrderId) throw new Error("An order must be selected.")
      return fetchOrder(detailOrderId)
    },
    enabled: detailOrderId !== null,
  })

  const createMutation = useMutation({
    mutationFn: createOrder,
    onSuccess: async (_result, variables) => {
      const signature = JSON.stringify(variables.items)
      createAttemptsRef.current.delete(signature)
      clearStoredIdempotencyKey(`${ORDER_ATTEMPT_STORAGE_PREFIX}${signature}`)
      setCreateOpen(false)
      setDraftItems([{ productId: "", quantity: "1" }])
      setCreateError(null)
      toast.success("Order placed successfully")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["orders"] }),
        queryClient.invalidateQueries({ queryKey: ["inventory"] }),
      ])
    },
    onError: (error) => {
      const requestError = {
        message:
          error instanceof Error ? error.message : "Unable to place order",
        details:
          error instanceof Error &&
          "details" in error &&
          Array.isArray(error.details)
            ? error.details
            : [],
        fields:
          error instanceof Error &&
          "fields" in error &&
          Array.isArray(error.fields)
            ? error.fields
            : [],
      }
      setCreateError(requestError)
      toast.error(requestError.message)
    },
    onSettled: () => {
      createInProgressRef.current = false
    },
  })

  const cancelMutation = useMutation({
    mutationFn: cancelOrder,
    onSuccess: async () => {
      setCancelOrderTarget(null)
      toast.success("Order cancelled")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["orders"] }),
        queryClient.invalidateQueries({ queryKey: ["inventory"] }),
      ])
    },
    onError: (cancelError) => {
      toast.error(
        cancelError instanceof Error
          ? cancelError.message
          : "Unable to cancel order"
      )
    },
  })

  useEffect(() => {
    if (isError) {
      toast.error(
        error instanceof Error ? error.message : "Failed to load orders"
      )
    }
  }, [isError, error])

  const orders = data?.data ?? EMPTY_ORDERS
  const products = inventoryQuery.data?.data ?? EMPTY_PRODUCTS

  const filteredOrders = useMemo(() => {
    const query = search.trim().toLowerCase()

    if (!query) return orders

    return orders.filter(
      (order) =>
        order.id.toLowerCase().includes(query) ||
        order.status.toLowerCase().includes(query) ||
        order.items.some(
          (item) =>
            item.name.toLowerCase().includes(query) ||
            item.productId.includes(query)
        )
    )
  }, [orders, search])

  const handleRefresh = async () => {
    const result = await refetch()

    if (result.isError) {
      toast.error("Unable to refresh orders")
    } else {
      toast.success("Orders refreshed")
    }
  }

  const handleCreateOrder = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()

    if (createInProgressRef.current || createMutation.isPending) {
      return
    }

    setCreateError(null)
    let items: CreateOrderRequest["items"]
    try {
      items = getOrderItemsPayload(draftItems)
    } catch (validationError) {
      toast.error(
        validationError instanceof Error
          ? validationError.message
          : "Check the order items and try again."
      )
      return
    }

    const signature = JSON.stringify(items)
    const storageKey = `${ORDER_ATTEMPT_STORAGE_PREFIX}${signature}`
    let idempotencyKey =
      createAttemptsRef.current.get(signature) ??
      getStoredIdempotencyKey(storageKey)

    if (!idempotencyKey) {
      try {
        idempotencyKey = createIdempotencyKey()
      } catch {
        toast.error("Failed to create this order")
        return
      }

      createAttemptsRef.current.set(signature, idempotencyKey)
      storeIdempotencyKey(storageKey, idempotencyKey)
    }

    createInProgressRef.current = true
    createMutation.mutate({
      items,
      idempotencyKey,
    })
  }

  const updateDraftItem = (index: number, updates: Partial<DraftItem>) => {
    setCreateError(null)
    setDraftItems((current) =>
      current.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...updates } : item
      )
    )
  }

  const handleCancelOrder = () => {
    if (!cancelOrderTarget || cancelMutation.isPending) return
    cancelMutation.mutate(cancelOrderTarget.id)
  }

  const closeCreateDialog = (open: boolean) => {
    if (open) {
      setCreateOpen(true)
      return
    }

    if (createInProgressRef.current || createMutation.isPending) {
      return
    }

    setDraftItems([{ productId: "", quantity: "1" }])
    setCreateError(null)
    setCreateOpen(false)
  }

  return (
    <div className="flex h-svh flex-col overflow-hidden bg-background">
      <div className="mx-auto flex min-h-0 w-full max-w-360 flex-1 flex-col gap-7 p-6 lg:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight">Orders</h1>
          </div>

          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleRefresh}
              disabled={isFetching}
            >
              <RefreshCw
                className={`mr-2 size-4 ${isRefetching ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="mr-2 size-4" />
              Create Order
            </Button>
          </div>
        </div>

        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card shadow-sm">
          <header className="flex flex-col gap-4 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h2 className="text-base font-semibold">Orders</h2>
              <p className="text-sm text-muted-foreground">
                {isPending ? "Loading orders..." : `${data?.total ?? 0} orders`}
              </p>
            </div>

            <div className="relative w-full sm:max-w-sm">
              <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search by order, product, or status..."
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="pl-9"
              />
            </div>
          </header>

          <div className="min-h-0 flex-1 overflow-auto">
            <Table className="[&_td+td]:border-l [&_th+th]:border-l">
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead className="pl-6">Order</TableHead>
                  <TableHead>Items</TableHead>
                  <TableHead className="text-right">Quantity</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="pr-6 text-left">Actions</TableHead>
                </TableRow>
              </TableHeader>

              <TableBody>
                {isPending &&
                  Array.from({ length: 4 }).map((_, index) => (
                    <TableRow key={index}>
                      {Array.from({ length: 6 }).map((__, cellIndex) => (
                        <TableCell
                          key={cellIndex}
                          className={
                            cellIndex === 0
                              ? "pl-6"
                              : cellIndex === 2
                                ? "text-right"
                                : cellIndex === 5
                                  ? "pr-6"
                                  : undefined
                          }
                        >
                          <div
                            className={`h-4 w-20 animate-pulse rounded bg-muted ${
                              cellIndex === 2 ? "ml-auto" : ""
                            }`}
                          />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}

                {!isPending &&
                  !isError &&
                  filteredOrders.map((order) => (
                    <TableRow key={order.id}>
                      <TableCell className="pl-6 font-medium">
                        #{order.id}
                      </TableCell>
                      <TableCell>
                        <div className="max-w-md truncate">
                          {order.items.map((item) => item.name).join(", ")}
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {order.items
                          .reduce((total, item) => total + item.quantity, 0)
                          .toLocaleString()}
                      </TableCell>
                      <TableCell>
                        {order.status === "ACTIVE" ? (
                          <Badge variant="secondary">Active</Badge>
                        ) : (
                          <Badge variant="outline">Cancelled</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {formatDate(order.createdAt)}
                      </TableCell>
                      <TableCell className="pr-6">
                        <div className="flex justify-start gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setDetailOrderId(order.id)}
                          >
                            <Eye className="mr-1.5 size-4" />
                            View
                          </Button>
                          {order.status === "ACTIVE" && (
                            <Button
                              variant="destructive"
                              size="sm"
                              onClick={() => setCancelOrderTarget(order)}
                            >
                              Cancel
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}

                {!isPending && !isError && filteredOrders.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="h-36 text-center">
                      <div className="flex flex-col items-center gap-1">
                        <ClipboardList className="mb-1 size-8 text-muted-foreground/50" />
                        <p className="font-medium">
                          {search ? "No orders found" : "No orders yet"}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {search
                            ? "Try a different search term."
                            : "Create an order to see it listed here."}
                        </p>
                      </div>
                    </TableCell>
                  </TableRow>
                )}

                {isError && (
                  <TableRow>
                    <TableCell colSpan={6} className="h-36 text-center">
                      <div className="flex flex-col items-center gap-2">
                        <p className="font-medium">Unable to load orders</p>
                        <p className="text-sm text-muted-foreground">
                          {error instanceof Error
                            ? error.message
                            : "Something went wrong."}
                        </p>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => refetch()}
                        >
                          Try again
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </section>
      </div>

      <Dialog open={createOpen} onOpenChange={closeCreateDialog}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="text-xl">Create order</DialogTitle>
          </DialogHeader>

          <form onSubmit={handleCreateOrder} className="space-y-5">
            {createError &&
              createError.fields.length === 0 &&
              createError.details.length === 0 && (
                <div
                  role="alert"
                  className="space-y-1 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
                >
                  <p className="font-medium">{createError.message}</p>
                </div>
              )}

            {createError && createError.details.length > 0 && (
              <div
                role="alert"
                className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
              >
                <p className="font-medium">{createError.message}</p>
                {createError.details.map((detail, index) => (
                  <div
                    key={`${detail}-${index}`}
                    className="rounded-md border border-destructive/20 bg-background/70 px-3 py-2"
                  >
                    {detail}
                  </div>
                ))}
              </div>
            )}

            {inventoryQuery.isPending && (
              <p className="text-sm text-muted-foreground">
                Loading available products...
              </p>
            )}

            {inventoryQuery.isError && (
              <div className="space-y-2 rounded-md border border-destructive/30 p-3">
                <p className="text-sm text-destructive">
                  {inventoryQuery.error instanceof Error
                    ? inventoryQuery.error.message
                    : "Unable to load products."}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => inventoryQuery.refetch()}
                >
                  Try again
                </Button>
              </div>
            )}

            {!inventoryQuery.isPending &&
              !inventoryQuery.isError &&
              products.filter((product) => product.availableQuantity > 0)
                .length === 0 && (
                <p className="rounded-md border p-3 text-sm text-muted-foreground">
                  There are no products currently available to order.
                </p>
              )}

            <div className="space-y-3">
              {draftItems.map((item, index) => {
                const availableProducts = products.filter(
                  (product) =>
                    product.availableQuantity > 0 &&
                    (product.id === item.productId ||
                      !draftItems.some(
                        (otherItem, otherIndex) =>
                          otherIndex !== index &&
                          otherItem.productId === product.id
                      ))
                )
                const itemErrors =
                  createError?.fields.filter(
                    (field) => field.productId === item.productId
                  ) ?? []

                return (
                  <div
                    key={index}
                    className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_120px_auto]"
                  >
                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor={`order-product-${index}`}
                        className="text-sm font-medium"
                      >
                        Product
                      </label>
                      <select
                        id={`order-product-${index}`}
                        value={item.productId}
                        onChange={(event) =>
                          updateDraftItem(index, {
                            productId: event.target.value,
                          })
                        }
                        disabled={
                          createMutation.isPending ||
                          inventoryQuery.isPending ||
                          inventoryQuery.isError
                        }
                        required
                        className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                      >
                        <option value="">Choose a product</option>
                        {availableProducts.map((product) => (
                          <option key={product.id} value={product.id}>
                            {product.name} ({product.availableQuantity}{" "}
                            available)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor={`order-quantity-${index}`}
                        className="text-sm font-medium"
                      >
                        Quantity
                      </label>
                      <Input
                        id={`order-quantity-${index}`}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        // max={selectedProduct?.availableQuantity}
                        step={1}
                        value={item.quantity}
                        onChange={(event) =>
                          updateDraftItem(index, {
                            quantity: event.target.value,
                          })
                        }
                        disabled={createMutation.isPending}
                        required
                      />
                    </div>

                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={`Remove item ${index + 1}`}
                      onClick={() => {
                        setCreateError(null)
                        setDraftItems((current) =>
                          current.length === 1
                            ? [{ productId: "", quantity: "1" }]
                            : current.filter(
                                (_, itemIndex) => itemIndex !== index
                              )
                        )
                      }}
                      disabled={createMutation.isPending}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                    {itemErrors.map((fieldError, errorIndex) => (
                      <p
                        key={`${fieldError.productId}-${errorIndex}`}
                        role="alert"
                        className="col-span-full rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
                      >
                        {fieldError.error}
                      </p>
                    ))}
                  </div>
                )
              })}
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setCreateError(null)
                setDraftItems((current) => [
                  ...current,
                  { productId: "", quantity: "1" },
                ])
              }}
              disabled={
                createMutation.isPending ||
                draftItems.length >=
                  products.filter((product) => product.availableQuantity > 0)
                    .length
              }
            >
              <Plus className="mr-2 size-4" />
              Add product
            </Button>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => closeCreateDialog(false)}
                disabled={createMutation.isPending}
              >
                Close
              </Button>
              <Button
                type="submit"
                disabled={
                  createMutation.isPending ||
                  inventoryQuery.isPending ||
                  inventoryQuery.isError ||
                  products.every((product) => product.availableQuantity <= 0)
                }
              >
                {createMutation.isPending ? "Placing order..." : "Place Order"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={detailOrderId !== null}
        onOpenChange={(open) => {
          if (!open) setDetailOrderId(null)
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {detailOrderId ? `Order #${detailOrderId}` : "Order details"}
            </DialogTitle>
            <DialogDescription>
              Details and items associated with this order.
            </DialogDescription>
          </DialogHeader>

          {detailQuery.isPending && (
            <p className="text-sm text-muted-foreground">
              Loading order details...
            </p>
          )}
          {detailQuery.isError && (
            <div className="space-y-2">
              <p className="text-sm text-destructive">
                {detailQuery.error instanceof Error
                  ? detailQuery.error.message
                  : "Unable to load order details."}
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => detailQuery.refetch()}
              >
                Try again
              </Button>
            </div>
          )}
          {detailQuery.data && (
            <div className="space-y-5">
              <dl className="grid gap-3">
                <div className="flex items-center gap-1 text-sm">
                  <dt className="text-muted-foreground">Status:</dt>
                  <dd>
                    {detailQuery.data.status === "ACTIVE" ? (
                      <Badge variant="secondary">Active</Badge>
                    ) : (
                      <Badge variant="outline">Cancelled</Badge>
                    )}
                  </dd>
                </div>
                <div className="flex items-center gap-1 text-sm">
                  <dt className="text-muted-foreground">Created:</dt>
                  <dd>{formatDate(detailQuery.data.createdAt)}</dd>
                </div>
                {detailQuery.data.cancelledAt && (
                  <div className="flex items-center gap-1 text-sm">
                    <dt className="text-muted-foreground">Cancelled:</dt>
                    <dd>{formatDate(detailQuery.data.cancelledAt)}</dd>
                  </div>
                )}
              </dl>

              <div className="space-y-2">
                <h3 className="text-sm font-medium">Items</h3>
                <div className="overflow-x-auto rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Product</TableHead>
                        <TableHead className="pr-4 text-right">
                          Quantity
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {detailQuery.data.items.map((item) => (
                        <TableRow key={item.id}>
                          <TableCell>{item.name}</TableCell>
                          <TableCell className="pr-4 text-right tabular-nums">
                            {item.quantity}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={cancelOrderTarget !== null}
        onOpenChange={(open) => {
          if (!open && !cancelMutation.isPending) setCancelOrderTarget(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel this order?</DialogTitle>
            <DialogDescription>
              Order #{cancelOrderTarget?.id} will be cancelled and its reserved
              inventory will be restored. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setCancelOrderTarget(null)}
              disabled={cancelMutation.isPending}
            >
              Keep order
            </Button>
            <Button
              variant="destructive"
              onClick={handleCancelOrder}
              disabled={cancelMutation.isPending}
            >
              {cancelMutation.isPending
                ? "Cancelling..."
                : "Confirm cancellation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
