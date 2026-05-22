import type { ReactNode } from "react";
import { useLocation } from "wouter";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";

type TopNavItem = {
  href: string;
  label: string;
  key: string;
};

const NAV_ITEMS: TopNavItem[] = [
  { href: "#/", label: "Dashboard", key: "/" },
  { href: "#/analytics", label: "Analytics", key: "/analytics" },
  { href: "#/charts", label: "Charts", key: "/charts" },
  { href: "#/research", label: "Research", key: "/research" },
  { href: "#/backtest", label: "Backtest", key: "/backtest" },
];

export function TopNav(props: {
  title: string;
  subtitle: string;
  children?: ReactNode;
}) {
  const [location] = useLocation();
  const { user, logout } = useAuth();

  return (
    <header className="sticky top-0 z-50 border-b border-border/50 bg-background/95 backdrop-blur-sm">
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 max-w-[1600px] mx-auto">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-3">
            <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-label="TradeBot AI Logo">
              <rect
                x="2"
                y="2"
                width="28"
                height="28"
                rx="6"
                stroke="currentColor"
                strokeWidth="2"
                className="text-primary"
              />
              <path
                d="M8 22L12 14L18 18L24 8"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="text-primary"
              />
              <circle cx="24" cy="8" r="2.5" fill="currentColor" className="text-primary" />
            </svg>
            <div>
              <h1 className="text-sm font-semibold tracking-tight">{props.title}</h1>
              <p className="text-[11px] text-muted-foreground">{props.subtitle}</p>
            </div>
          </div>

          <nav className="flex items-center gap-1 rounded-lg border border-border/60 bg-card/70 p-1">
            {NAV_ITEMS.map((item) => {
              const active = location === item.key;
              return (
                <a
                  key={item.key}
                  href={item.href}
                  className={cn(
                    "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {user ? (
            <>
              <div className="rounded-md border border-border/70 bg-card/80 px-3 py-1.5 text-xs text-muted-foreground">
                {user.username}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                onClick={() => {
                  void logout();
                }}
              >
                Logout
              </Button>
            </>
          ) : null}
          {props.children}
        </div>
      </div>
    </header>
  );
}
