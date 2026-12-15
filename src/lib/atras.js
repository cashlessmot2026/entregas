/* Ventanas que se cierran con el botón Atrás del celular (o del navegador).
   Cada ventana abierta agrega una entrada al historial; Atrás cierra solo la de más arriba. */
import { useCallback, useEffect, useRef } from "react";

const pila = [];
let escuchando = false;

function onPop() {
  const top = pila.pop();
  if (top) { top.pushed = false; top.cerrar(); }
}

/* Devuelve la función para cerrar la ventana desde un botón (← o ✕). */
export function useCerrarConAtras(onClose) {
  const ref = useRef(null);
  if (!ref.current) ref.current = { pushed: false, cerrar: onClose };
  ref.current.cerrar = onClose;

  useEffect(() => {
    const item = ref.current;
    if (!escuchando) { window.addEventListener("popstate", onPop); escuchando = true; }
    if (!item.pushed) { window.history.pushState({ rlPop: true }, ""); item.pushed = true; }
    if (!pila.includes(item)) pila.push(item);
    return () => { const i = pila.indexOf(item); if (i >= 0) pila.splice(i, 1); };
  }, []);

  return useCallback(() => {
    if (ref.current.pushed) window.history.back();
    else ref.current.cerrar();
  }, []);
}
