import "./styles/tokens.css";
import "katex/dist/katex.min.css";
import "./styles/app.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { startConnection } from "./store/actions";

async function boot() {
  // Dev only: `?mock` swaps the server for an in-browser fake (see lib/mock-server.ts).
  if (import.meta.env.DEV && new URLSearchParams(location.search).has("mock")) {
    const { installMockServer } = await import("./lib/mock-server");
    installMockServer(new URLSearchParams(location.search).get("mock") ?? "");
  }
  startConnection();
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void boot();
