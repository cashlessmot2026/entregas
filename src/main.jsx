import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StoreProvider, ToastProvider } from "./store.jsx";
import App from "./App.jsx";
import "./styles.css";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <ToastProvider>
      <StoreProvider>
        <App />
      </StoreProvider>
    </ToastProvider>
  </StrictMode>
);

/* ---------- Service worker (PWA instalable + offline) ---------- */
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  // si todavía no se ha tocado nada, la versión nueva se aplica sola; si ya se está trabajando, se avisa con la barra
  let tocado = false;
  ["pointerdown", "keydown"].forEach((t) => window.addEventListener(t, () => { tocado = true; }, { once: true, capture: true }));
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").then((reg) => {
      const showUpdate = (worker) => {
        if (!tocado) { worker.postMessage("SKIP_WAITING"); return; }
        document.querySelector(".update-bar")?.remove();
        const bar = document.createElement("div");
        bar.className = "update-bar";
        bar.innerHTML = 'Hay una nueva versión de la app. <button>Actualizar</button>';
        bar.querySelector("button").onclick = () => worker.postMessage("SKIP_WAITING");
        document.body.appendChild(bar);
      };
      if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const w = reg.installing;
        w && w.addEventListener("statechange", () => {
          if (w.state === "installed" && navigator.serviceWorker.controller) showUpdate(w);
        });
      });
      // una pestaña que queda abierta varios días también se entera de las versiones nuevas
      const buscar = () => { if (!document.hidden) reg.update().catch(() => {}); };
      document.addEventListener("visibilitychange", buscar);
      setInterval(buscar, 30 * 60 * 1000);
    }).catch((e) => console.warn("SW no registrado:", e));

    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    });
  });
}
