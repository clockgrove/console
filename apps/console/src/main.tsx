/// <reference types="vite/client" />

import { createRoot } from "react-dom/client";
import { ConsoleApp } from "./app.js";
import "./console.css";

const element = document.getElementById("root");
if (!element) throw new Error("missing application root");
// The console runs on its own origin and reaches the world's origin directly; the world names the
// console's origin among its client origins (`--client-origin`), so the browser lets it read the answers.
createRoot(element).render(<ConsoleApp />);
