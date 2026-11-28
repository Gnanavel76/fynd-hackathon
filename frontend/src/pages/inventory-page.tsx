import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import toast from "react-hot-toast"
import { Package, RefreshCw, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { formatDate } from "@/lib/utils"
import { fetchInventory } from "@/services/inventory.service"

export default function InventoryPage() {
  const [search, setSearch] = useState("")

  const { data, isPending, isError, error, isFetching, isRefetching, refetch } =
    useQuery({
      queryKey: ["inventory"],
      queryFn: fetchInventory,
    })

  useEffect(() => {
    if (isError) {
      toast.error(
        error instanceof Error ? error.message : "Failed to load inventory"
      )
    }
  }, [isError, error])

  const inventory = data?.data ?? []

  const filteredInventory = useMemo(() => {
    const query = search.trim().toLowerCase()

    if (!query) return inventory

    return inventory.filter((item) => item.name.toLowerCase().includes(query))
  }, [inventory, search])

  const handleRefresh = async () => {
    const result = await refetch()

    if (result.isError) {
      toast.error("Unable to refresh inventory")
    } else {
      toast.success("Inventory refreshed")
    }
  }

  return (
    <div className="flex h-svh flex-col overflow-hidden bg-background">
      <div className="mx-auto flex min-h-0 w-full max-w-360 flex-1 flex-col gap-7 p-6 lg:p-8">
        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight">Inventory</h1>
          </div>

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
        </div>

        {/* Products */}
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card shadow-sm">
          <header className="flex flex-col gap-4 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h2 className="text-base font-semibold">Products</h2>
              <p className="text-sm text-muted-foreground">
                {isPending
                  ? "Loading inventory..."
                  : `${data?.total ?? 0} products in your inventory`}
              </p>
            </div>

            <div className="relative w-full sm:max-w-sm">
              <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search by product name..."
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="pl-9"
              />
            </div>
          </header>

          <div className="min-h-0 flex-1 overflow-auto">
            <Table className="table-fixed [&_th+th]:border-l [&_td+td]:border-l">
              <colgroup>
                <col className="w-[45%]" />
                <col className="w-[10%]" />
                <col className="w-[10%]" />
                <col className="w-[10%]" />
                <col className="w-[20%]" />
              </colgroup>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead className="w-28 pl-6">Product</TableHead>
                  <TableHead className="text-right">Available</TableHead>
                  <TableHead className="text-right">Reserved</TableHead>
                  <TableHead className="text-right">Total stock</TableHead>
                  <TableHead className="pr-6 text-left">
                    Last updated
                  </TableHead>
                </TableRow>
              </TableHeader>

              <TableBody>
                {isPending &&
                  Array.from({ length: 4 }).map((_, index) => (
                    <TableRow key={index}>
                      {Array.from({ length: 5 }).map((__, cellIndex) => (
                        <TableCell
                          key={cellIndex}
                          className={
                            cellIndex === 0
                              ? "pl-6"
                              : cellIndex === 4
                                ? "pr-6"
                                : "text-right"
                          }
                        >
                          <div
                            className={`h-4 w-20 animate-pulse rounded bg-muted ${
                              cellIndex > 0 && cellIndex < 4 ? "ml-auto" : ""
                            }`}
                          />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}

                {!isPending &&
                  !isError &&
                  filteredInventory.map((item) => {
                    const total = item.availableQuantity + item.reservedQuantity

                    return (
                      <TableRow key={item.id}>
                        <TableCell className="pl-6">{item.name}</TableCell>

                        <TableCell className="text-right font-medium tabular-nums">
                          {item.availableQuantity}
                        </TableCell>

                        <TableCell className="text-right text-muted-foreground tabular-nums">
                          {item.reservedQuantity}
                        </TableCell>

                        <TableCell className="text-right tabular-nums">
                          {total}
                        </TableCell>
                        <TableCell className="pr-6 text-sm text-muted-foreground">
                          {formatDate(item.updatedAt)}
                        </TableCell>
                      </TableRow>
                    )
                  })}

                {!isPending && !isError && filteredInventory.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="h-36 text-center">
                      <div className="flex flex-col items-center gap-1">
                        <Package className="mb-1 size-8 text-muted-foreground/50" />
                        <p className="font-medium">
                          {search ? "No products found" : "No inventory yet"}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {search
                            ? "Try a different search term."
                            : "Products will appear here once available."}
                        </p>
                      </div>
                    </TableCell>
                  </TableRow>
                )}

                {isError && (
                  <TableRow>
                    <TableCell colSpan={5} className="h-36 text-center">
                      <div className="flex flex-col items-center gap-2">
                        <p className="font-medium">Unable to load inventory</p>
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
    </div>
  )
}
