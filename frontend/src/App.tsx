import { Outlet } from "react-router-dom"
import { Toaster } from "react-hot-toast"
import { TooltipProvider } from "@/components/ui/tooltip"
import { AppSidebar } from "@/components/app-sidebar"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"

export function App() {
  return (
    <TooltipProvider>
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset>
          <Outlet />
          <Toaster position="top-center" />
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  )
}

export default App
