import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import VendedorApp from "./VendedorApp.jsx";
import ErrorBoundary from "../components/ErrorBoundary.jsx";
import "../styles.css";
import "../admin/admin.css";
import "./vendedor.css";

createRoot(document.getElementById("root")).render(
  <StrictMode><ErrorBoundary onReset={() => window.location.reload()}><VendedorApp /></ErrorBoundary></StrictMode>
);
