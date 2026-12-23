import { useCallback, useEffect, useMemo, useState } from "react";
import { useStore, useToast } from "../store.jsx";
import { auxApi } from "../lib/supabase.js";
import { money, normText, navUrl } from "../lib/utils.js";

const cuando = (iso) => (iso ? new Date(iso).toLocaleString("es-CO", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

function restante(iso) {
  const h = Math.floor((new Date(iso) - Date.now()) / 3600000);
  if (h < 1) return "menos de 1 hora";
  return h < 24 ? h + " h" : Math.floor(h / 24) + " d " + (h % 24) + " h";
}

const mensaje = (e) => (/could not find the function|schema cache/i.test(e.message || "")
  ? "Falta ejecutar supabase/schema.sql en Supabase para activar esta pestaña."
  : /failed to fetch|networkerror|load failed/i.test(e.message || "") ? "No hay conexión con el servidor." : e.message);

/* Facturas en estado Reenvío de todos los auxiliares. Cualquiera puede tomar una y anexarla a su ruta.
   Las que nadie toma salen del listado a los 4 días (siguen en el sistema). */
export default function FacturasReenvio({ onNavigate }) {
  const { state, actions } = useStore();
  const toast = useToast();
  const [lista, setLista] = useState(null);
  const [error, setError] = useState("");
  const [cargando, setCargando] = useState(false);
  const [tomando, setTomando] = useState("");
  const [busqueda, setBusqueda] = useState("");
  const { session, route, facturas } = state;
  const { usuario, pin } = session;

  const cargar = useCallback(async () => {
    if (!navigator.onLine) { setError("Necesitas internet para ver las facturas de reenvío."); return; }
    setCargando(true);
    try { setLista(await auxApi.reenviosDisponibles(usuario, pin)); setError(""); }
    catch (e) { setError(mensaje(e)); }
    finally { setCargando(false); }
  }, [usuario, pin]);

  // se mantiene al día: otro auxiliar puede tomar una factura mientras se mira el listado
  useEffect(() => {
    cargar();
    const refrescar = () => { if (document.visibilityState === "visible") cargar(); };
    const t = setInterval(refrescar, 30000);
    document.addEventListener("visibilitychange", refrescar);
    window.addEventListener("online", refrescar);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", refrescar); window.removeEventListener("online", refrescar); };
  }, [cargar]);

  const enMiRuta = useMemo(() => new Set(facturas.map((f) => String(f.numero))), [facturas]);
  const visibles = useMemo(() => {
    const t = normText(busqueda);
    return (lista || []).filter((f) => !t || [f.numero, f.cliente, f.razon_social, f.sucursal, f.auxiliar, f.vendedor, f.barrio, f.direccion]
      .some((v) => normText(v).includes(t)));
  }, [lista, busqueda]);

  const bloqueo = !route.rutaId ? "Aún no tienes una ruta cargada: cuando la tengas podrás tomar facturas."
    : route.terminada ? "Tu ruta está terminada. Para tomar facturas, reábrela en el Panel general o carga la ruta de hoy." : "";

  const tomar = async (f) => {
    if (!confirm(`¿Tomar la factura #${f.numero} de ${f.cliente || "cliente sin nombre"} (${money(f.valor)})?\nSe anexará a tu ruta: ${route.placa || "-"} · planilla ${route.planilla || "-"} · ${route.fecha || "-"}. Los demás ya no la verán en este listado.`)) return;
    setTomando(f.ruta_id + f.numero);
    try {
      const nueva = await auxApi.tomarReenvio(usuario, pin, f.ruta_id, f.numero, route.rutaId);
      actions.mergeAsignada({ fecha: route.fecha, planilla: route.planilla, facturas: [nueva] });
      toast(`Factura #${f.numero} anexada a tu ruta`, "success");
    } catch (e) { toast(mensaje(e), "error"); }
    finally { setTomando(""); cargar(); }
  };

  return (
    <div className="panel">
      <div className="rz-top">
        <h2>🔁 Facturas de reenvío</h2>
        <button className="btn btn-outline btn-sm" onClick={cargar} disabled={cargando}>{cargando ? "Actualizando..." : "⟳ Actualizar"}</button>
      </div>
      <p className="hint">Facturas en estado Reenvío de todos los auxiliares. Toma una para anexarla a tu ruta. Si nadie la toma en 4 días, sale de este listado.</p>
      {bloqueo && <div className="rz-aviso">⚠ {bloqueo} <button className="btn btn-xs btn-outline" onClick={() => onNavigate("dashboard")}>Ir al Panel general</button></div>}
      {error && <div className="rz-aviso">⚠ {error}</div>}

      <div className="search-bar">
        <input className="inp search-inp" type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)}
          placeholder="🔍 Buscar por factura, cliente, barrio, vendedor o auxiliar..." />
      </div>
      {lista && <div className="count-lbl">{visibles.length} factura(s)</div>}

      {!lista && !error && <div className="empty">Cargando facturas...</div>}
      {lista && !visibles.length && <div className="empty">{lista.length ? "Ninguna factura coincide con la búsqueda." : "No hay facturas de reenvío disponibles."}</div>}

      {visibles.map((f) => {
        const mia = enMiRuta.has(String(f.numero));
        const id = f.ruta_id + f.numero;
        const datos = [
          ["Razón social", f.razon_social], ["Sucursal", f.sucursal], ["Vendedor", f.vendedor],
          ["Dirección", [f.direccion, f.barrio, f.ciudad].filter(Boolean).join(", ")], ["Teléfono", f.telefono],
          ["Cantidad", f.cantidad_inv == null ? "" : Number(f.cantidad_inv)],
          ["La dejó en reenvío", (f.auxiliar || "-") + (f.mia ? " (tú)" : "")], ["Fecha del reenvío", cuando(f.reenvio_at)],
          ["Ruta de origen", [f.placa, f.planilla && "planilla " + f.planilla, f.fecha].filter(Boolean).join(" · ")],
          ["Combos / obsequios", f.obsequio ? f.obsequio_detalle || "Sí" : ""], ["Observaciones", f.observaciones]
        ].filter(([, v]) => v !== "" && v != null);
        return (
          <div key={id} className="fac-card rz-card">
            <div className="fac-head">
              <div>
                <div className="fac-title">Factura #{f.numero} <span className="badge badge-info">↻ REENVÍO</span></div>
                <div className="fac-sub"><b>{f.cliente || "Sin nombre de cliente"}</b></div>
                <div className="fac-sub">⏳ Sale del listado en {restante(f.vence_at)}</div>
              </div>
              <div className="fac-total">{money(f.valor)}<div className="fac-total-label">Valor factura</div></div>
            </div>
            <dl className="rz-datos">
              {datos.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
            </dl>
            <div className="rz-acciones">
              {mia ? <span className="badge badge-warn">Ya está en tu ruta actual</span> : (
                <button className="btn btn-primary btn-sm" disabled={!!bloqueo || !!tomando} onClick={() => tomar(f)}>
                  {tomando === id ? "Anexando..." : "➕ Tomar y anexar a mi ruta"}
                </button>
              )}
              {f.lat != null && f.lng != null && <a className="btn btn-outline btn-sm" href={navUrl(f.lat, f.lng)} target="_blank" rel="noreferrer">🧭 Navegar</a>}
              {f.telefono && <a className="btn btn-outline btn-sm" href={"tel:" + f.telefono}>📞 Llamar</a>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
