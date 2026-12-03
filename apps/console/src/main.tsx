/// <reference types="vite/client" />

import { createRoot } from "react-dom/client";
import { ConsoleApp } from "./app.js";
import { WorldMcpAccess } from "./tools/mcp-access.js";
import "./console.css";

const element = document.getElementById("root");
if (!element) throw new Error("missing application root");
// The console is served on the runtime's origin (in development, Vite proxies the runtime's routes),
// so the runtime's authentication pages and the protocol share it.
createRoot(element).render(
  ["/mcp/tokens", "/mcp/consent", "/sign-in"].includes(location.pathname) ? (
    <WorldMcpAccess />
  ) : (
    <ConsoleApp origin={location.origin} />
  ),
);
