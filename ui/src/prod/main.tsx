import "./fonts/fonts.css";
import "./theme.css";
import "./ui/ui.css";
import "./ui/list.css";
import "./shell/shell.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import ProdApp from "./ProdApp";
import { buildSettings } from "./settings";

const root = document.getElementById("root");
if (!root) throw new Error("no #root element");
createRoot(root).render(
  <StrictMode>
    <ProdApp settings={buildSettings()} />
  </StrictMode>,
);
