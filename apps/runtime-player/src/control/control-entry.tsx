import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { PlayerRoot } from "./player-root";
import { CompactPlayer } from "./compact-player";
import "../styles/global.css";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Runtime Player Control root element was not found.");
}

createRoot(rootElement).render(
  <StrictMode>
    <PlayerRoot surface="control" Content={CompactPlayer} />
  </StrictMode>
);
