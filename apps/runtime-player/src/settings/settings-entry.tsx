import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PlayerRoot } from "../control/player-root";
import { SettingsWindow } from "./settings-window";
import "../styles/global.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PlayerRoot surface="settings" Content={SettingsWindow} />
  </StrictMode>
);
