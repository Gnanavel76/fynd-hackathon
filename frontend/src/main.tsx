import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createBrowserRouter, Navigate, RouterProvider } from "react-router-dom"
import { ThemeProvider } from "@/components/theme-provider.tsx"
import InventoryPage from "@/pages/inventory-page"
import OrderPage from "@/pages/order-page"
import SimulatorPage from "@/pages/simulator-page"
import App from "./App.tsx"
import "./index.css"

const router = createBrowserRouter([
  {
    element: <App />,
    children: [
      { index: true, element: <Navigate to="/inventory" replace /> },
      { path: "/inventory", element: <InventoryPage /> },
      { path: "/order", element: <OrderPage /> },
      { path: "/simulator", element: <SimulatorPage /> },
      { path: "*", element: <Navigate to="/inventory" replace /> },
    ],
  },
])

const queryClient = new QueryClient()

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>
)



