import { lazy, Suspense, useEffect, useState } from "react";
import { NavLink, Route, Routes } from "react-router";
import { BarChart3, ListChecks, Send, Settings as SettingsIcon, ShieldAlert, Timer } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { AppShell, type Theme } from "@/components/AppShell";
import { ensureProjectZScripts, useRuntime } from "@/lib/runtime";
import Workspace from "./pages/Workspace";
import { GlobalAsymptoteProvider } from "@/components/metrics-widgets";
import "./App.css";

const Metrics = lazy(() => import("./pages/Metrics"));
const Schedules = lazy(() => import("./pages/Schedules"));
const Lists = lazy(() => import("./pages/Lists"));
const Settings = lazy(() => import("./pages/Settings"));
const Issues = lazy(() => import("./pages/Issues"));

const nav = [
  { to: "/", label: "Workspace", icon: Send, end: true },
  { to: "/lists", label: "Execution lists", icon: ListChecks },
  { to: "/metrics", label: "Metrics", icon: BarChart3 },
  { to: "/schedules", label: "Schedules", icon: Timer },
  { to: "/issues", label: "Issues", icon: ShieldAlert },
  { to: "/settings", label: "Settings", icon: SettingsIcon },
];

const STANDALONE_THEME_KEY = "lightyear-theme";
const PZ_THEME_KEY = "project-z-theme";

function Shell({
  theme,
  onToggleTheme,
  isProjectZ,
}: {
  theme: Theme;
  onToggleTheme: () => void;
  isProjectZ: boolean;
}) {
  return (
    <div className="flex h-screen w-screen overflow-hidden bg-zinc-950 text-zinc-100">
      {isProjectZ ? (
        <pz-shell app="lightyear">
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              title={item.label}
              aria-label={item.label}
            >
              <item.icon className="h-[18px] w-[18px]" />
            </NavLink>
          ))}
        </pz-shell>
      ) : (
        <AppShell theme={theme} onToggleTheme={onToggleTheme}>
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              title={item.label}
              aria-label={item.label}
              className="ly-rail-btn"
            >
              <item.icon className="h-[18px] w-[18px]" />
            </NavLink>
          ))}
        </AppShell>
      )}
      <GlobalAsymptoteProvider>
        <main className="min-w-0 flex-1 overflow-hidden">
          <Suspense fallback={<div className="p-6 text-sm text-zinc-500">Loading workspace…</div>}>
            <Routes>
              <Route path="/" element={<Workspace />} />
              <Route path="/lists" element={<Lists />} />
              <Route path="/metrics" element={<Metrics />} />
              <Route path="/schedules" element={<Schedules />} />
              <Route path="/issues" element={<Issues />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="*" element={<Workspace />} />
            </Routes>
          </Suspense>
        </main>
      </GlobalAsymptoteProvider>
    </div>
  );
}

export default function App() {
  const { isProjectZ } = useRuntime();
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const saved =
        localStorage.getItem(STANDALONE_THEME_KEY) ?? localStorage.getItem(PZ_THEME_KEY);
      return saved === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });

  useEffect(() => {
    if (!isProjectZ) return;
    ensureProjectZScripts();
    try {
      const pzTheme = localStorage.getItem(PZ_THEME_KEY);
      if (pzTheme === "dark" || pzTheme === "light") setTheme(pzTheme);
    } catch {
      /* ignore */
    }
    const follow = (event: Event) => {
      const next = (event as CustomEvent<{ theme: Theme }>).detail?.theme;
      if (next === "dark" || next === "light") setTheme(next);
    };
    addEventListener("pz-themechange", follow);
    return () => removeEventListener("pz-themechange", follow);
  }, [isProjectZ]);

  useEffect(() => {
    document.documentElement.dataset.lightyearTheme = theme;
    if (isProjectZ) document.documentElement.dataset.projectZTheme = theme;
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.classList.toggle("light", theme === "light");
    try {
      localStorage.setItem(isProjectZ ? PZ_THEME_KEY : STANDALONE_THEME_KEY, theme);
    } catch {
      /* ignore */
    }
  }, [theme, isProjectZ]);

  return (
    <>
      <Shell
        theme={theme}
        isProjectZ={isProjectZ}
        onToggleTheme={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
      />
      <Toaster theme={theme} />
    </>
  );
}
