import { Switch, Route, Router } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./lib/queryClient";
import { Toaster } from "@/components/ui/toaster";
import Dashboard from "@/pages/dashboard";
import AnalyticsPage from "@/pages/analytics";
import ChartsPage from "@/pages/charts";
import BacktestPage from "@/pages/backtest";
import LoginPage from "@/pages/login";
import NotFound from "@/pages/not-found";
import { ExplainabilityDashboard } from "@/pages/explainability";
import { useEffect, useState } from "react";
import { AuthProvider, useAuth } from "./lib/auth";

function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [, setTheme] = useState<"dark" | "light">("dark");

  useEffect(() => {
    // Default to dark for trading dashboard
    document.documentElement.classList.add("dark");
    setTheme("dark");
  }, []);

  return <>{children}</>;
}

function AppRouter() {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <div className="min-h-screen bg-background" />;
  }

  if (!user) {
    return <LoginPage />;
  }

  return (
    <Switch>
      <Route path="/" component={Dashboard} />
      <Route path="/analytics" component={AnalyticsPage} />
      <Route path="/charts" component={ChartsPage} />
      <Route path="/research" component={BacktestPage} />
      <Route path="/backtest" component={BacktestPage} />
      <Route path="/explainability" component={ExplainabilityDashboard} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ThemeProvider>
          <Router hook={useHashLocation}>
            <AppRouter />
          </Router>
          <Toaster />
        </ThemeProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
