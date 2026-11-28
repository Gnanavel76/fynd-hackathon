import * as React from "react"
import { NavLink, useLocation } from "react-router-dom"

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar"
import {
  ClipboardListIcon,
  PackageIcon,
  RadioIcon,
  ShoppingCart,
} from "lucide-react"

type NavItem = {
  title: string
  url: string
  icon: React.ComponentType<{ className?: string }>
}

const navItems: NavItem[] = [
  {
    title: "Inventory",
    url: "/inventory",
    icon: PackageIcon,
  },
  {
    title: "Orders",
    url: "/order",
    icon: ClipboardListIcon,
  },
  {
    title: "Simulator",
    url: "/simulator",
    icon: RadioIcon,
  },
]

function isItemActive(pathname: string, url: string) {
  return pathname === url || pathname.startsWith(`${url}/`)
}

function NavMenu({ items, pathname }: { items: NavItem[]; pathname: string }) {
  return (
    <SidebarMenu>
      {items.map((item) => (
        <SidebarMenuItem key={item.title}>
          <SidebarMenuButton
            tooltip={item.title}
            isActive={isItemActive(pathname, item.url)}
            render={<NavLink to={item.url} />}
          >
            <item.icon />
            <span>{item.title}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  )
}

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const { pathname } = useLocation()

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              tooltip="Stocks"
              render={<NavLink to="/inventory" />}
            >
              <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                <ShoppingCart className="size-4" />
              </div>
              <div className="grid flex-1 text-left text-xl leading-tight group-data-[collapsible=icon]:hidden">
                <span className="truncate font-semibold">StockOps</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <NavMenu items={navItems} pathname={pathname} />
        </SidebarGroup>
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  )
}
