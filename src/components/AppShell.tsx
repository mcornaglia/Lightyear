import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Moon, PanelLeft, Sun } from "lucide-react";
import { assetUrl } from "@/lib/runtime";

const FOLD_KEY = "ly.sidebar-collapsed";

export type Theme = "dark" | "light";

interface AppShellProps {
  theme: Theme;
  onToggleTheme: () => void;
  children: ReactNode;
}

export function AppShell({ theme, onToggleTheme, children }: AppShellProps) {
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(FOLD_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle("ly-sidebar-collapsed", collapsed);
    try {
      localStorage.setItem(FOLD_KEY, collapsed ? "1" : "");
    } catch {
      /* ignore */
    }
  }, [collapsed]);

  return (
    <aside className="ly-rail" aria-label="Lightyear navigation">
      <Link
        to="/"
        className="ly-rail-brand"
        title="Lightyear — API workbench"
        aria-label="Lightyear home"
      >
        <span className="ly-rail-brand-badge">
          <img src={assetUrl("brand/lightyear-logo.png")} alt="Lightyear" />
        </span>
      </Link>

      <button
        type="button"
        className="ly-rail-btn"
        onClick={() => setCollapsed((prev) => !prev)}
        title={collapsed ? "Show sidebar" : "Hide sidebar"}
        aria-label={collapsed ? "Show sidebar" : "Hide sidebar"}
        aria-pressed={collapsed}
      >
        <PanelLeft className="h-[18px] w-[18px]" />
      </button>

      <hr className="ly-rail-sep" />

      <nav className="flex flex-col items-center gap-2" aria-label="Views">
        {children}
      </nav>

      <span className="flex-1" />

      <button
        type="button"
        className="ly-rail-btn"
        onClick={onToggleTheme}
        title={theme === "dark" ? "Light mode" : "Dark mode"}
        aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      >
        {theme === "dark" ? (
          <Sun className="h-[18px] w-[18px]" />
        ) : (
          <Moon className="h-[18px] w-[18px]" />
        )}
      </button>
    </aside>
  );
}
