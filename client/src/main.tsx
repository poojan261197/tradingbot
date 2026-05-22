import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

if (!window.location.hash) {
  const configuredRoute = import.meta.env.VITE_DEFAULT_ROUTE;
  const defaultRoute =
    typeof configuredRoute === "string" && configuredRoute.startsWith("/")
      ? configuredRoute
      : "/";
  window.location.hash = `#${defaultRoute}`;
}

createRoot(document.getElementById("root")!).render(<App />);
