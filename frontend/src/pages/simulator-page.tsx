import { useMemo, useState, type Dispatch, type SetStateAction } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  Activity,
  CheckCircle2,
  CircleDashed,
  Play,
  RefreshCw,
  ShoppingBag,
  XCircle,
  Zap,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  fetchInventory,
  fetchInventoryItem,
} from "@/services/inventory.service"
import type { InventoryItem } from "@/services/inventory.service"
import { cancelOrder, createOrder, fetchOrders } from "@/services/order.service"
import type { Order } from "@/services/order.service"
import { createIdempotencyKey } from "@/lib/idempotency"

type ScenarioStatus = "idle" | "running" | "passed" | "failed"

interface ScenarioEvidence {
  orders: Order[]
  inventory: InventoryItem[]
}

interface ScenarioResult {
  id: string
  title: string
  description: string
  status: ScenarioStatus
  summary: string
  details: string[]
  evidence?: ScenarioEvidence
}

const SCENARIOS: ScenarioResult[] = [
  {
    id: "last-unit",
    title: "Last-unit race",
    description: "Two different request keys compete for one remaining unit.",
    status: "idle",
    summary: "Not run yet",
    details: [],
  },
  {
    id: "same-key-retry",
    title: "Overlapping retry",
    description:
      "Concurrent requests with the same key and payload share one order.",
    status: "idle",
    summary: "Not run yet",
    details: [],
  },
  {
    id: "key-conflict",
    title: "Changed retry payload",
    description:
      "Reusing a key with a different payload is rejected without a second reservation.",
    status: "idle",
    summary: "Not run yet",
    details: [],
  },
  {
    id: "atomic-failure",
    title: "All-or-nothing reservation",
    description:
      "A multi-item request with insufficient stock leaves every item unchanged.",
    status: "idle",
    summary: "Not run yet",
    details: [],
  },
  {
    id: "cancellation",
    title: "Repeated cancellation",
    description: "Cancelling twice releases the reservation exactly once.",
    status: "idle",
    summary: "Not run yet",
    details: [],
  },
]

function expect(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function uniqueOrders(orders: (Order | undefined)[]): Order[] {
  return Array.from(
    new Map(
      orders
        .filter((order): order is Order => order !== undefined)
        .map((order) => [order.id, order])
    ).values()
  )
}

function updateScenario(
  setResults: Dispatch<SetStateAction<ScenarioResult[]>>,
  id: string,
  patch: Partial<ScenarioResult>
) {
  setResults((current) =>
    current.map((scenario) =>
      scenario.id === id ? { ...scenario, ...patch } : scenario
    )
  )
}

async function runLastUnitRace(
  inventory: InventoryItem[]
): Promise<Pick<ScenarioResult, "summary" | "details" | "evidence">> {
  const product = inventory.find((item) => item.availableQuantity === 1)
  expect(
    product !== undefined,
    "No product currently has exactly one available unit. Restore a seed product's stock and try again."
  )

  const before = await fetchInventoryItem(product.id)
  expect(
    before.availableQuantity === 1,
    `${before.name} no longer has exactly one available unit. Refresh and retry.`
  )

  const keyA = createIdempotencyKey()
  const keyB = createIdempotencyKey()
  let created: Order[] = []

  try {
    const attempts = await Promise.allSettled([
      createOrder({
        idempotencyKey: keyA,
        items: [{ productId: product.id, quantity: 1 }],
      }),
      createOrder({
        idempotencyKey: keyB,
        items: [{ productId: product.id, quantity: 1 }],
      }),
    ])
    const successfulAttempts = attempts.flatMap((attempt) =>
      attempt.status === "fulfilled" ? [attempt.value] : []
    )
    const responseStatuses = attempts.map((attempt) =>
      attempt.status === "fulfilled"
        ? attempt.value.status
        : attempt.reason instanceof Error &&
            "status" in attempt.reason &&
            typeof attempt.reason.status === "number"
          ? attempt.reason.status
          : undefined
    )
    created = uniqueOrders(successfulAttempts.map((attempt) => attempt.data))

    const winner = successfulAttempts.find(
      (attempt) => attempt.status === 201
    )?.data
    const conflict = attempts.find(
      (attempt) =>
        attempt.status === "rejected" &&
        attempt.reason instanceof Error &&
        "status" in attempt.reason &&
        attempt.reason.status === 409
    )
    expect(
      responseStatuses.filter((status) => status === 201).length === 1 &&
        responseStatuses.filter((status) => status === 409).length === 1 &&
        winner !== undefined,
      `Expected one created order and one conflict; received ${responseStatuses
        .map((status) =>
          status === undefined ? "an unknown error" : `HTTP ${status}`
        )
        .join(" and ")}.`
    )

    const afterRace = await fetchInventoryItem(product.id)
    expect(
      afterRace.availableQuantity === 0,
      `Expected stock to reach 0 after the race, got ${afterRace.availableQuantity}.`
    )

    const records = (await fetchOrders()).data.filter((order) =>
      [keyA, keyB].includes(order.idempotencyKey)
    )
    expect(
      records.length === 1 && records[0]?.id === winner.id,
      "The final order records do not contain exactly the winning order."
    )

    await cancelOrder(winner.id)
    const restored = await fetchInventoryItem(product.id)
    expect(
      restored.availableQuantity === 1,
      `Cleanup did not restore the original stock; got ${restored.availableQuantity}.`
    )
    const finalOrders = (await fetchOrders()).data.filter((order) =>
      [keyA, keyB].includes(order.idempotencyKey)
    )
    expect(
      finalOrders.length === 1 && finalOrders[0]?.status === "CANCELLED",
      "Expected the winning order to be cancelled after the race check."
    )
    created = []

    return {
      summary: "Passed: one buyer won; the other received a conflict.",
      details: [
        `${before.name} started with 1 available unit.`,
        `Concurrent responses: ${responseStatuses
          .map((status) =>
            status === undefined ? "an unknown error" : `HTTP ${status}`
          )
          .join(" and ")}.`,
        `The losing request was rejected${
          conflict?.status === "rejected" && conflict.reason instanceof Error
            ? `: ${conflict.reason.message}`
            : "."
        }`,
        "Stock reached 0 during the race, then returned to 1 after cleanup.",
      ],
      evidence: {
        orders: finalOrders,
        inventory: [afterRace, restored],
      },
    }
  } finally {
    if (created.length > 0) {
      await Promise.all(created.map((order) => cancelOrder(order.id)))
    }
  }
}

async function runSameKeyRetry(
  inventory: InventoryItem[]
): Promise<Pick<ScenarioResult, "summary" | "details" | "evidence">> {
  const product = inventory.find((item) => item.availableQuantity > 0)
  expect(
    product !== undefined,
    "No product has available stock for a retry test."
  )

  const before = await fetchInventoryItem(product.id)
  expect(before.availableQuantity > 0, `${before.name} is no longer in stock.`)

  const key = createIdempotencyKey()
  let created: Order[] = []

  try {
    const makeRequest = () =>
      createOrder({
        idempotencyKey: key,
        items: [{ productId: product.id, quantity: 1 }],
      })
    const [attemptA, attemptB] = await Promise.all([
      makeRequest(),
      makeRequest(),
    ])
    created = uniqueOrders([attemptA.data, attemptB.data])

    expect(
      [attemptA.status, attemptB.status].sort().join(",") === "200,201",
      `Expected HTTP 201 and HTTP 200 for concurrent retries; received ${attemptA.status} and ${attemptB.status}.`
    )
    expect(
      attemptA.data.id === attemptB.data.id,
      "Concurrent retries returned different order IDs."
    )

    const afterReserve = await fetchInventoryItem(product.id)
    expect(
      afterReserve.availableQuantity === before.availableQuantity - 1,
      "The same-key requests did not reserve exactly one unit."
    )
    const records = (await fetchOrders()).data.filter(
      (order) => order.idempotencyKey === key
    )
    expect(
      records.length === 1 && records[0]?.id === attemptA.data.id,
      "Expected exactly one persisted order for the idempotency key."
    )

    const orderId = attemptA.data.id
    await cancelOrder(orderId)
    const restored = await fetchInventoryItem(product.id)
    expect(
      restored.availableQuantity === before.availableQuantity,
      "Cleanup did not restore the original stock."
    )
    const finalRecords = (await fetchOrders()).data.filter(
      (order) => order.idempotencyKey === key
    )
    expect(
      finalRecords.length === 1 && finalRecords[0]?.status === "CANCELLED",
      "Expected the retry test order to be cancelled after cleanup."
    )
    created = []

    return {
      summary:
        "Passed: both requests returned the same order and reserved once.",
      details: [
        `Concurrent responses: HTTP ${attemptA.status} and HTTP ${attemptB.status}.`,
        `Both responses returned order #${orderId}; only one order record exists for this key.`,
        `Available stock changed from ${before.availableQuantity} to ${afterReserve.availableQuantity}, then was restored.`,
      ],
      evidence: {
        orders: finalRecords,
        inventory: [afterReserve, restored],
      },
    }
  } finally {
    if (created.length > 0) {
      await Promise.all(created.map((order) => cancelOrder(order.id)))
    }
  }
}

async function runKeyConflict(
  inventory: InventoryItem[]
): Promise<Pick<ScenarioResult, "summary" | "details" | "evidence">> {
  const product = inventory.find((item) => item.availableQuantity > 0)
  expect(
    product !== undefined,
    "No product has available stock for a key-conflict test."
  )

  const before = await fetchInventoryItem(product.id)
  expect(before.availableQuantity > 0, `${before.name} is no longer in stock.`)

  const key = createIdempotencyKey()
  let created: Order[] = []

  try {
    const original = await createOrder({
      idempotencyKey: key,
      items: [{ productId: product.id, quantity: 1 }],
    })
    created = uniqueOrders([original.data])
    expect(original.status === 201, "The original order was not created.")

    let conflictStatus: number | undefined
    let conflictMessage: string | undefined
    try {
      const changed = await createOrder({
        idempotencyKey: key,
        items: [{ productId: product.id, quantity: 2 }],
      })
      created = uniqueOrders([...created, changed.data])
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !("status" in error) ||
        typeof error.status !== "number"
      ) {
        throw error
      }
      conflictStatus = error.status
      conflictMessage = error.message
    }
    expect(
      conflictStatus === 409,
      `Expected HTTP 409 for a changed payload, received ${
        conflictStatus ?? "a successful response"
      }.`
    )

    const afterConflict = await fetchInventoryItem(product.id)
    expect(
      afterConflict.availableQuantity === before.availableQuantity - 1,
      "The conflicting retry changed inventory."
    )
    const records = (await fetchOrders()).data.filter(
      (order) => order.idempotencyKey === key
    )
    expect(
      records.length === 1 && records[0]?.id === original.data.id,
      "The conflicting retry created or changed an order record."
    )

    await cancelOrder(original.data.id)
    const restored = await fetchInventoryItem(product.id)
    expect(
      restored.availableQuantity === before.availableQuantity,
      "Cleanup did not restore the original stock."
    )
    const finalRecords = (await fetchOrders()).data.filter(
      (order) => order.idempotencyKey === key
    )
    expect(
      finalRecords.length === 1 && finalRecords[0]?.status === "CANCELLED",
      "Expected the original order to be cancelled after cleanup."
    )
    created = []

    return {
      summary: "Passed: the changed payload conflicted without changing state.",
      details: [
        `Original request created order #${original.data.id}.`,
        `Changed-payload retry returned HTTP ${conflictStatus}${
          conflictMessage ? `: ${conflictMessage}` : "."
        }`,
        "Exactly one order record remained for the key; stock changed only for the original request.",
      ],
      evidence: {
        orders: finalRecords,
        inventory: [afterConflict, restored],
      },
    }
  } finally {
    if (created.length > 0) {
      await Promise.all(created.map((order) => cancelOrder(order.id)))
    }
  }
}

async function runAtomicFailure(
  inventory: InventoryItem[]
): Promise<Pick<ScenarioResult, "summary" | "details" | "evidence">> {
  const firstProduct = inventory.find((item) => item.availableQuantity > 0)
  expect(
    firstProduct !== undefined,
    "No in-stock product is available for the atomicity test."
  )

  const secondProduct = inventory.find((item) => item.id !== firstProduct.id)
  expect(
    secondProduct !== undefined,
    "The atomicity test requires at least two inventory products."
  )

  const before = await Promise.all([
    fetchInventoryItem(firstProduct.id),
    fetchInventoryItem(secondProduct.id),
  ])
  expect(
    before[0]!.availableQuantity > 0,
    `${firstProduct.name} is no longer in stock.`
  )

  const key = createIdempotencyKey()
  const requestedItems = [
    { productId: firstProduct.id, quantity: 1 },
    {
      productId: secondProduct.id,
      quantity: before[1]!.availableQuantity + 1,
    },
  ]
  let created: Order[] = []

  try {
    let failureStatus: number | undefined
    try {
      const attempt = await createOrder({
        idempotencyKey: key,
        items: requestedItems,
      })
      created = uniqueOrders([attempt.data])
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !("status" in error) ||
        typeof error.status !== "number"
      ) {
        throw error
      }
      failureStatus = error.status
    }
    expect(
      failureStatus === 409,
      `Expected HTTP 409 for insufficient multi-item stock, received ${
        failureStatus ?? "a successful response"
      }.`
    )

    const after = await Promise.all(
      before.map((item) => fetchInventoryItem(item.id))
    )
    expect(
      after.every(
        (item, index) =>
          item.availableQuantity === before[index]!.availableQuantity &&
          item.reservedQuantity === before[index]!.reservedQuantity
      ),
      "Inventory changed even though the multi-item reservation failed."
    )
    const records = (await fetchOrders()).data.filter(
      (order) => order.idempotencyKey === key
    )
    expect(records.length === 0, "A failed reservation left an order record.")

    return {
      summary: "Passed: the request failed and neither product changed.",
      details: [
        `${firstProduct.name}: requested 1; stock remained ${after[0]!.availableQuantity}.`,
        `${secondProduct.name}: requested ${requestedItems[1]!.quantity}; stock remained ${after[1]!.availableQuantity}.`,
        `The API returned HTTP ${failureStatus}; no order record exists for the request key.`,
      ],
      evidence: { orders: records, inventory: after },
    }
  } finally {
    if (created.length > 0) {
      await Promise.all(created.map((order) => cancelOrder(order.id)))
    }
  }
}

async function runCancellation(
  inventory: InventoryItem[]
): Promise<Pick<ScenarioResult, "summary" | "details" | "evidence">> {
  const product = inventory.find((item) => item.availableQuantity > 0)
  expect(
    product !== undefined,
    "No product has available stock for a cancellation test."
  )

  const before = await fetchInventoryItem(product.id)
  expect(before.availableQuantity > 0, `${before.name} is no longer in stock.`)

  const key = createIdempotencyKey()
  let created: Order[] = []

  try {
    const attempt = await createOrder({
      idempotencyKey: key,
      items: [{ productId: product.id, quantity: 1 }],
    })
    created = uniqueOrders([attempt.data])
    expect(
      attempt.status === 201,
      `Expected HTTP 201 to create the cancellation test order, received HTTP ${attempt.status}.`
    )

    const afterReserve = await fetchInventoryItem(product.id)
    expect(
      afterReserve.availableQuantity === before.availableQuantity - 1,
      "The test order did not reserve exactly one unit."
    )

    const firstCancel = await cancelOrder(attempt.data.id)
    const secondCancel = await cancelOrder(attempt.data.id)
    const restored = await fetchInventoryItem(product.id)
    expect(
      firstCancel.status === "CANCELLED" && secondCancel.status === "CANCELLED",
      "Both cancellation calls should return the cancelled order."
    )
    expect(
      restored.availableQuantity === before.availableQuantity,
      `Expected stock to return to ${before.availableQuantity}, got ${restored.availableQuantity}.`
    )

    const records = (await fetchOrders()).data.filter(
      (order) => order.idempotencyKey === key
    )
    expect(
      records.length === 1 && records[0]?.status === "CANCELLED",
      "Expected one cancelled order record after repeated cancellation."
    )
    created = []

    return {
      summary: "Passed: repeated cancellation released the unit exactly once.",
      details: [
        `Order #${attempt.data.id} reserved 1 unit of ${product.name}.`,
        "Both cancellation calls returned CANCELLED.",
        `Available stock returned to exactly ${before.availableQuantity}.`,
      ],
      evidence: {
        orders: records,
        inventory: [afterReserve, restored],
      },
    }
  } finally {
    if (created.length > 0) {
      await Promise.all(created.map((order) => cancelOrder(order.id)))
    }
  }
}

const scenarioRunners: Record<
  string,
  (
    inventory: InventoryItem[]
  ) => Promise<Pick<ScenarioResult, "summary" | "details" | "evidence">>
> = {
  "last-unit": runLastUnitRace,
  "same-key-retry": runSameKeyRetry,
  "key-conflict": runKeyConflict,
  "atomic-failure": runAtomicFailure,
  cancellation: runCancellation,
}

function StatusBadge({ status }: { status: ScenarioStatus }) {
  if (status === "passed") {
    return (
      <Badge className="border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 />
        Passed
      </Badge>
    )
  }
  if (status === "failed") {
    return (
      <Badge variant="destructive">
        <XCircle />
        Failed
      </Badge>
    )
  }
  if (status === "running") {
    return (
      <Badge className="border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-400">
        <RefreshCw className="animate-spin" />
        Running
      </Badge>
    )
  }
  return (
    <Badge variant="secondary">
      <CircleDashed />
      Not run
    </Badge>
  )
}

export default function SimulatorPage() {
  const inventoryQuery = useQuery({
    queryKey: ["simulator-inventory"],
    queryFn: fetchInventory,
  })
  const inventory = inventoryQuery.data?.data ?? []
  const [results, setResults] = useState<ScenarioResult[]>(SCENARIOS)
  const [selectedId, setSelectedId] = useState(SCENARIOS[0]!.id)
  const [isRunning, setIsRunning] = useState(false)
  const [isRunningAll, setIsRunningAll] = useState(false)
  const [runningScenarioId, setRunningScenarioId] = useState<string | null>(
    null
  )
  const [isRetrying, setIsRetrying] = useState(false)
  const [loadError, setLoadError] = useState("")

  const refreshInventory = async () => {
    const refreshed = await inventoryQuery.refetch()
    if (refreshed.isError) throw refreshed.error
    if (!refreshed.data) throw new Error("The inventory response was empty.")
    return refreshed.data.data
  }

  const selectedScenario = useMemo(
    () => results.find((scenario) => scenario.id === selectedId) ?? results[0]!,
    [results, selectedId]
  )
  const passedCount = results.filter(
    (scenario) => scenario.status === "passed"
  ).length

  const visibleLoadError =
    loadError ||
    (inventoryQuery.isError
      ? inventoryQuery.error instanceof Error
        ? inventoryQuery.error.message
        : "Unable to load inventory."
      : "")

  const runScenarios = async (scenarioIds: string[]) => {
    if (isRunning) return

    setIsRunning(true)
    setIsRunningAll(scenarioIds.length > 1)
    setLoadError("")
    const firstScenarioId = scenarioIds[0]
    if (firstScenarioId) {
      setSelectedId(firstScenarioId)
      setRunningScenarioId(firstScenarioId)
      updateScenario(setResults, firstScenarioId, {
        status: "running",
        summary: "Preparing live inventory snapshot…",
        details: [],
        evidence: undefined,
      })
    }

    try {
      const latestInventory = await refreshInventory()
      for (const id of scenarioIds) {
        setRunningScenarioId(id)
        setSelectedId(id)
        updateScenario(setResults, id, {
          status: "running",
          summary: "Running against the live API…",
          details: [],
          evidence: undefined,
        })

        try {
          const outcome = await scenarioRunners[id]!(latestInventory)
          updateScenario(setResults, id, {
            ...outcome,
            status: "passed",
          })
        } catch (error) {
          updateScenario(setResults, id, {
            status: "failed",
            summary:
              error instanceof Error ? error.message : "Scenario failed.",
            details: [],
            evidence: undefined,
          })
        }
      }
    } catch (error) {
      if (firstScenarioId) {
        updateScenario(setResults, firstScenarioId, {
          status: "failed",
          summary:
            error instanceof Error ? error.message : "Unable to reach the API.",
          details: [],
          evidence: undefined,
        })
      }
      setLoadError(
        error instanceof Error ? error.message : "Unable to reach the API."
      )
    } finally {
      try {
        await refreshInventory()
      } catch (error) {
        setLoadError(
          error instanceof Error
            ? `Inventory refresh failed: ${error.message}`
            : "Inventory refresh failed."
        )
      }
      setRunningScenarioId(null)
      setIsRunningAll(false)
      setIsRunning(false)
    }
  }

  const retryInventory = async () => {
    if (isRunning) return

    setIsRetrying(true)
    setLoadError("")

    try {
      await refreshInventory()
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "Unable to refresh inventory."
      )
    } finally {
      setIsRetrying(false)
    }
  }

  const allScenarioIds = SCENARIOS.map((scenario) => scenario.id)
  const inventoryUnavailable =
    inventoryQuery.isFetching || inventory.length === 0 || !!visibleLoadError
  const showInventoryLoadingStatus =
    inventoryQuery.isFetching && !isRunning && !isRetrying

  return (
    <div className="min-h-full bg-background">
      <div className="mx-auto w-full max-w-360 space-y-7 p-6 lg:p-8">
        <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold tracking-tight">
              Reservation simulator
            </h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              A tool for simulating the scenarios outlined in the hackathon
              challenge.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              className="w-40 max-w-full justify-center"
              onClick={() => void runScenarios(allScenarioIds)}
              disabled={isRunning || inventoryUnavailable}
            >
              {isRunningAll ? <RefreshCw className="animate-spin" /> : <Zap />}
              {isRunningAll ? "Running checks…" : "Run all checks"}
            </Button>
          </div>
        </header>

        {visibleLoadError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-4 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          >
            <span>{visibleLoadError}</span>
            <Button
              size="sm"
              variant="outline"
              className="w-28 max-w-full justify-center"
              onClick={() => void retryInventory()}
              disabled={isRetrying || isRunning}
            >
              {isRetrying && <RefreshCw className="animate-spin" />}
              {isRetrying ? "Retrying…" : "Try again"}
            </Button>
          </div>
        )}

        <section className="grid gap-4 sm:grid-cols-2">
          <Card size="sm">
            <CardContent className="flex flex-row items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">
                  Total Products
                </p>
                {showInventoryLoadingStatus ? (
                  <div
                    role={showInventoryLoadingStatus ? "status" : undefined}
                    className="flex items-center gap-1.5 text-xs"
                  >
                    <RefreshCw className="size-3 h-9 animate-spin" />
                    Loading inventory
                  </div>
                ) : (
                  <p className="mt-1 text-2xl font-semibold tabular-nums">
                    {inventoryQuery.isPending ? "—" : inventory.length}
                  </p>
                )}
              </div>
              <div className="rounded-lg bg-muted p-2.5">
                <ShoppingBag className="size-5 text-muted-foreground" />
              </div>
            </CardContent>
          </Card>
          <Card size="sm">
            <CardContent className="flex flex-row items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">
                  Checks passed this session
                </p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">
                  {passedCount} / {SCENARIOS.length}
                </p>
              </div>
              <div className="rounded-lg bg-emerald-500/10 p-2.5">
                <Activity className="size-5 text-emerald-600" />
              </div>
            </CardContent>
          </Card>
        </section>

        <div className="grid items-start gap-4 xl:grid-cols-2">
          <Card>
            <CardHeader className="border-b">
              <CardTitle>Scenario checks</CardTitle>
              <CardDescription>
                Each check uses fresh unique request keys and restores any
                successful reservation when it finishes.
              </CardDescription>
            </CardHeader>
            <CardContent className="gap-0 p-0">
              {results.map((scenario, index) => (
                <div
                  key={scenario.id}
                  className={`flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between ${
                    index < results.length - 1 ? "border-b" : ""
                  } ${
                    selectedId === scenario.id
                      ? "bg-muted/30"
                      : "hover:bg-muted/20"
                  }`}
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => setSelectedId(scenario.id)}
                    aria-label={`Inspect ${scenario.title} results`}
                  >
                    <div className="mb-1.5 flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">
                        {String(index + 1).padStart(2, "0")} · {scenario.title}
                      </span>
                      <StatusBadge status={scenario.status} />
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {scenario.description}
                    </p>
                    <p
                      aria-hidden={scenario.status === "idle"}
                      className={`mt-2 line-clamp-2 h-8 overflow-hidden text-xs leading-4 ${
                        scenario.status === "failed"
                          ? "text-destructive"
                          : "text-muted-foreground"
                      } ${scenario.status === "idle" ? "invisible" : ""}`}
                    >
                      {scenario.summary}
                    </p>
                  </button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-32 max-w-full shrink-0 justify-center"
                    onClick={() => void runScenarios([scenario.id])}
                    disabled={isRunning || inventoryUnavailable}
                  >
                    {scenario.id === runningScenarioId ? (
                      <>
                        <RefreshCw className="animate-spin" />
                        {scenario.summary.startsWith("Preparing")
                          ? "Preparing…"
                          : "Running…"}
                      </>
                    ) : (
                      <>
                        <Play />
                        Run check
                      </>
                    )}
                  </Button>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="border-b">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <CardTitle>Run evidence</CardTitle>
                  <CardDescription>
                    {selectedScenario.title} · API responses and final records
                  </CardDescription>
                </div>
                <StatusBadge status={selectedScenario.status} />
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              <div
                className={`rounded-lg border p-4 text-sm ${
                  selectedScenario.status === "failed"
                    ? "border-destructive/30 bg-destructive/5 text-destructive"
                    : selectedScenario.status === "passed"
                      ? "border-emerald-500/30 bg-emerald-500/5"
                      : "bg-muted/30"
                }`}
              >
                {selectedScenario.summary}
              </div>

              {selectedScenario.details.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Assertions</h3>
                  <ul className="space-y-2">
                    {selectedScenario.details.map((detail) => (
                      <li
                        key={detail}
                        className="flex gap-2 text-sm text-muted-foreground"
                      >
                        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                        <span>{detail}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {selectedScenario.evidence && (
                <>
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold">
                      Order records ({selectedScenario.evidence.orders.length})
                    </h3>
                    {selectedScenario.evidence.orders.length > 0 ? (
                      <div className="space-y-2">
                        {selectedScenario.evidence.orders.map((order) => (
                          <div
                            key={order.id}
                            className="rounded-lg border bg-muted/20 p-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium">
                                Order #{order.id}
                              </span>
                              <Badge
                                variant={
                                  order.status === "ACTIVE"
                                    ? "default"
                                    : "secondary"
                                }
                              >
                                {order.status}
                              </Badge>
                            </div>
                            <p className="mt-2 text-sm">
                              {order.items
                                .map(
                                  (item) => `${item.name} × ${item.quantity}`
                                )
                                .join(", ")}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
                        No order was created for this request.
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold">
                      Inventory records (
                      {selectedScenario.evidence.inventory.length})
                    </h3>
                    <div className="overflow-x-auto rounded-lg border">
                      <Table>
                        <TableHeader>
                          <TableRow className="bg-muted/40">
                            <TableHead>Product</TableHead>
                            <TableHead className="text-right">
                              Available
                            </TableHead>
                            <TableHead className="text-right">
                              Reserved
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {selectedScenario.evidence.inventory.map(
                            (item, index) => (
                              <TableRow key={`${item.id}-${index}`}>
                                <TableCell>
                                  <div className="font-medium">{item.name}</div>
                                </TableCell>
                                <TableCell className="text-right font-medium tabular-nums">
                                  {item.availableQuantity}
                                </TableCell>
                                <TableCell className="text-right text-muted-foreground tabular-nums">
                                  {item.reservedQuantity}
                                </TableCell>
                              </TableRow>
                            )
                          )}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
