"use client";

import Link from "next/link";
import { Wordmark } from "@/components/brand/wordmark";
import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  BellRing,
  Building2,
  CalendarDays,
  Handshake,
  LayoutDashboard,
  ListTodo,
  LogOut,
  MessageSquare,
  Plug,
  Radio,
  Send,
  Settings,
  Users,
  Workflow,
  Menu,
  Network,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

type SidebarUser = { name: string; email: string; role: string } | null;

// Sidebar: at most 7 primary destinations; the rest sit under a
// section label (caption, ink-muted).
const SECTIONS = [
  {
    key: "sectionOutbound",
    items: [
      { href: "/outbound", key: "outbound", icon: Send },
      { href: "/action-centre", key: "actionCentre", icon: BellRing },
    ],
  },
  {
    key: "sectionSales",
    items: [
      { href: "/dashboard", key: "dashboard", icon: LayoutDashboard },
      { href: "/connections", key: "connections", icon: Network },
      { href: "/organizations", key: "organizations", icon: Building2 },
      { href: "/contacts", key: "contacts", icon: Users },
      { href: "/deals", key: "deals", icon: Handshake },
      { href: "/meetings", key: "meetings", icon: CalendarDays },
      { href: "/tasks", key: "tasks", icon: ListTodo },
      { href: "/chat", key: "chat", icon: MessageSquare },
    ],
  },
  {
    key: "sectionPlatform",
    items: [
      { href: "/automations", key: "automations", icon: Workflow },
      { href: "/connectors", key: "connectors", icon: Plug },
      { href: "/events", key: "events", icon: Radio },
      { href: "/admin", key: "admin", icon: Settings },
    ],
  },
] as const;

/** Logo, navigation and account footer: the fixed sidebar on wide screens, the slide-out menu below that. */
function SidebarBody({ user, onNavigate }: { user: SidebarUser; onNavigate?: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const t = useTranslations("nav");

  async function logout() {
    await fetch("/api/v1/auth/logout", { method: "POST" }).catch(() => null);
    router.push("/login");
    router.refresh();
  }

  return (
    <>
      <div className="flex h-16 shrink-0 items-center px-5">
        <Link
          href="/outbound"
          onClick={onNavigate}
          className="flex rounded-sm focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface-warm focus-visible:outline-none"
        >
          <Wordmark className="h-6" />
        </Link>
      </div>
      {/* a tap on any link closes the slide-out menu */}
      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-2" onClick={(e) => (e.target as HTMLElement).closest("a") && onNavigate?.()}>
        {SECTIONS.map((section) => (
          <div key={section.key} className="space-y-1">
            <p className="px-3 pb-1 text-caption text-ink-muted">{t(section.key)}</p>
            {section.items.map(({ href, key, icon: Icon }) => {
              const active = pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    // taller rows on touch screens (tablets)
                    "flex h-9 items-center gap-3 rounded-full px-4 text-label transition-colors duration-150 pointer-coarse:h-11 focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface-warm focus-visible:outline-none",
                    active
                      ? "bg-action text-on-action"
                      : "text-ink-body hover:bg-surface-sunken hover:text-ink",
                  )}
                >
                  <Icon className="size-4" strokeWidth={2} aria-hidden />
                  {t(key)}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="space-y-3 border-t border-line p-4">
        {user && (
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-label text-ink">{user.name}</p>
              <p className="truncate text-caption text-ink-muted">{user.role}</p>
            </div>
            <Button
              size="icon-sm"
              variant="ghost"
              className="shrink-0 text-ink-muted pointer-coarse:size-10"
              title={t("logout")}
              aria-label={t("logout")}
              onClick={logout}
            >
              <LogOut className="size-4" />
            </Button>
          </div>
        )}
        <p className="text-caption text-ink-muted">{t("tagline")}</p>
      </div>
    </>
  );
}

/** Fixed sidebar from 1024px up (laptops, tablets in landscape). */
export function AppSidebar({ user }: { user: SidebarUser }) {
  return (
    <aside className="hidden h-dvh w-60 shrink-0 flex-col border-r border-line bg-surface-warm lg:flex">
      <SidebarBody user={user} />
    </aside>
  );
}

/**
 * Below 1024px (tablets in portrait, phones): a slim top bar whose menu
 * button slides the same navigation in, so pages get the full width.
 */
export function AppTopBar({ user }: { user: SidebarUser }) {
  const t = useTranslations("nav");
  const [open, setOpen] = useState(false);

  return (
    <div className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-surface-warm/95 px-2 backdrop-blur lg:hidden">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button variant="ghost" size="icon" className="size-11" aria-label={t("menu")}>
            <Menu className="size-5" aria-hidden />
          </Button>
        </SheetTrigger>
        <SheetContent side="left" className="w-72 gap-0 bg-surface-warm p-0 data-[side=left]:w-72" showCloseButton={false}>
          <SheetTitle className="sr-only">{t("menu")}</SheetTitle>
          <SheetDescription className="sr-only">{t("tagline")}</SheetDescription>
          <SidebarBody user={user} onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
      <Link href="/dashboard" className="flex rounded-sm px-1 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none">
        <Wordmark className="h-4" />
      </Link>
    </div>
  );
}
