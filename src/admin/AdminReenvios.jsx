import { useCallback, useEffect, useMemo, useState } from "react";
import { adminApi, faltaSql } from "../lib/supabase.js";
import { normText, todayStr } from "../lib/utils.js";
import { fmtMoney } from "./analytics.js";
import { DetalleFactura } from "./AdminFacturas.jsx";

const DIA = 86400000;
const cuando = (iso) => (iso ? new Date(iso).toLocaleString("es-CO", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
const duracion = (ms) => { const h = Math.max(0, Math.floor(ms / 3600000)); return h < 24 ? h + " h" : Math.floor(h / 24) + " d " + (h % 24) + " h"; };
const msDesde = (iso, fin) => (iso ? (fin ? new Date(fin) : Date.now()) - new Date(iso) : 0);
const mensaje = (e) => (faltaSql(e) ? "Falta ejecutar supabase/schema.sql en Supabase para activar este módulo." : e.message);
const estadoDe = (x) => (x.confirmada || x.estado === "Reenvío" ? x.estado : "Pendiente");
const BADGE = { OK: "b-green", "Dev Parcial": "b-orange", "Dev Total": "b-red", "Reenvío": "b-blue", Pendiente: "b-gray" };
const POR = { auxiliar: "la tomó el auxiliar", admin: "la asignó el administrador" };
const hace30 = () => { const d = new Date(Date.now() - 30 * DIA); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };

const VISTAS = [
  { id: "abiertas", label: "Sin resolver", f: (x) => x.situacion !== "resuelta" },
  { id: "disponible", label: "Sin asignar", f: (x) => x.situacion === "disponible" },
  { id: "tomada", label: "Ya tomadas", f: (x) => x.situacion === "tomada" },
  { id: "demoradas", label: "Más de 1 día", f: (x) => x.situacion !== "resuelta" && msDesde(x.primer_reenvio_at) > DIA },
  { id: "resuelta", label: "Resueltas", f: (x) => x.situacion === "resuelta" },
  { id: "todas", label: "Todas", f: () => true }
];

function Situacion({ x }) {
  if (x.situacion === "tomada") return <><span className="bdg b-orange">✋ Ya tomada</span><small className="d-block">En la ruta de {x.auxiliar} · {POR[x.anexada_por] || "venía en el archivo de ruta"}</small></>;
  if (x.situacion === "resuelta") return <><span className={"bdg " + (BADGE[x.estado] || "b-green")}>✔ {x.estado === "OK" ? "Entregada" : x.estado}</span><small className="d-block">{x.auxiliar} · {cuando(x.resuelta_at)}</small></>;
  return <><span className="bdg b-blue">↻ Sin asignar</span><small className="d-block">{x.visible_auxiliares ? "Los auxiliares pueden tomarla" : "Más de 4 días: ya no la ven los auxiliares"}</small></>;
}

/* Elegir la ruta de destino para una o varias facturas */
function Asignar({ pass, items, toast, onClose, onListo }) {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [ruta, setRuta] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const tomadas = items.filter((x) => x.situacion === "tomada");

  useEffect(() => { adminApi.rutasAbiertas(pass).then(setDatos).catch((e) => setError(mensaje(e))); }, [pass]);
  const rutas = datos ? datos.rutas.filter((r) => !q || normText([r.auxiliar, r.placa, r.planilla, r.fecha].join(" ")).includes(normText(q))) : [];

  const asignar = async () => {
    setOcupado(true);
    const errores = [];
    for (const x of items) {
      try { await adminApi.asignarReenvio(pass, x.numero, ruta, x.situacion === "tomada"); }
      catch (e) { errores.push(e.message); }
    }
    setOcupado(false);
    const n = items.length - errores.length;
    if (n) toast(n + " factura(s) agregadas a la ruta", "success");
    onListo();
    if (errores.length) setError(errores.join(" · ")); else onClose();
  };

  return (
    <div className="adm-modal" onClick={onClose}>
      <div className="adm-modal-box" style={{ maxWidth: 620 }} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="adm-modal-h"><h3>Asignar {items.length === 1 ? "factura " + items[0].numero : items.length + " facturas"}</h3><button className="adm-x" onClick={onClose} aria-label="Cerrar">✕</button></div>
        {tomadas.length > 0 && <div className="novedad rojo">✋ Ya tomada: {tomadas.map((x) => `${x.numero} (en la ruta de ${x.auxiliar})`).join(", ")}. Si continúas, se le quita a ese auxiliar y pasa a la ruta que elijas.</div>}
        {error && <div className="novedad rojo">⚠ {error}</div>}
        <input className="inp" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 Buscar auxiliar, placa o planilla" />
        <div className="rv-rutas">
          {!datos && !error && <div className="empty">Cargando rutas...</div>}
          {rutas.map((r) => (
            <label key={r.id} className={"rv-ruta" + (ruta === r.id ? " on" : "")}>
              <input type="radio" name="rvRuta" checked={ruta === r.id} onChange={() => setRuta(r.id)} />
              <span><b>{r.auxiliar}</b><small>{r.fecha} · {r.placa || "-"} · planilla {r.planilla || "-"} · {r.facturas} facturas</small></span>
            </label>
          ))}
          {datos && !rutas.length && <div className="empty">{datos.rutas.length ? "Ninguna ruta coincide" : "No hay rutas abiertas"}</div>}
        </div>
        {datos && datos.sin_ruta.length > 0 && <p className="hint">Sin ruta abierta (no se les puede asignar hasta subirles una ruta o que reabran la suya): {datos.sin_ruta.join(", ")}.</p>}
        <div className="row-actions">
          <button className="btn btn-outline" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" disabled={!ruta || ocupado} onClick={asignar}>{ocupado ? "Asignando..." : "➕ Agregar a esta ruta"}</button>
        </div>
      </div>
    </div>
  );
}

/* Auxiliares que han tenido la factura, de la más reciente a la más antigua */
function Historial({ pass, x, onClose, onAsignar, onQuitar, onDetalle, version }) {
  const [lista, setLista] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let vivo = true;
    adminApi.reenvioHistorial(pass, x.numero).then((l) => vivo && setLista(l)).catch((e) => vivo && setError(mensaje(e)));
    return () => { vivo = false; };
  }, [pass, x.numero, version]);

  return (
    <div className="adm-modal" onClick={onClose}>
      <div className="adm-modal-box" style={{ maxWidth: 720 }} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="adm-modal-h">
          <div><h3>Factura {x.numero}</h3><div className="muted">{x.cliente} · {fmtMoney(x.valor)} · Vendedor: {x.vendedor || "-"}</div></div>
          <button className="adm-x" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        <div className="rv-asignar">
          <div style={{ flex: 1 }}><Situacion x={x} /></div>
          {x.situacion !== "resuelta" && <button className="btn btn-sm btn-primary" onClick={() => onAsignar([x])}>{x.situacion === "tomada" ? "🔄 Pasar a otro auxiliar" : "➕ Asignar a una ruta"}</button>}
        </div>
        <h4 style={{ margin: "0 0 12px" }}>Historial de auxiliares</h4>
        {error && <div className="warn">⚠ {error}</div>}
        {!lista && !error && <div className="empty">Cargando historial...</div>}
        {(lista || []).map((h) => {
          const est = estadoDe(h);
          return (
            <div key={h.ruta_id + (h.quitada_at || "")} className={"rv-hist" + (h.quitada_at ? " quitada" : "")}>
              <b>{h.auxiliar || "Sin auxiliar"}</b> <span className={"bdg " + (BADGE[est] || "b-gray")}>{est}</span>
              {h.quitada_at && <span className="bdg b-gray" style={{ marginLeft: 6 }}>{h.motivo === "reasignada" ? "Pasada a otro auxiliar" : "Eliminada de la ruta"} · {cuando(h.quitada_at)}</span>}
              <small>Ruta {h.fecha || "-"} · {h.placa || "-"} · planilla {h.planilla || "-"} · {h.ruta_estado === "cerrada" ? "terminada" : "en curso"}</small>
              <small>En su ruta desde {cuando(h.asignada_at)}{h.anexada_por ? " (" + POR[h.anexada_por] + ")" : ""}{h.reenvio_at ? " · en reenvío desde " + cuando(h.reenvio_at) : ""}{h.entregada_at ? " · gestionada " + cuando(h.entregada_at) : ""}</small>
              {h.causal && <small>Causal: {h.causal}</small>}
              {h.observaciones && <small>Observaciones: {h.observaciones}</small>}
              {!h.quitada_at && (
                <div style={{ marginTop: 6, display: "flex", gap: 6 }}>
                  <button className="btn btn-xs btn-outline" onClick={() => onDetalle({ ruta_id: h.ruta_id, numero: x.numero, estado: est })}>Ver detalle</button>
                  {est !== "OK" && !est.startsWith("Dev") && <button className="btn btn-xs btn-danger" onClick={() => onQuitar(x, h)}>🗑 Eliminar de esta ruta</button>}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function AdminReenvios({ pass, toast, cargar }) {
  const [desde, setDesde] = useState(hace30);
  const [hasta, setHasta] = useState(todayStr);
  const [lista, setLista] = useState(null);
  const [error, setError] = useState("");
  const [cargando, setCargando] = useState(false);
  const [vista, setVista] = useState("abiertas");
  const [q, setQ] = useState("");
  const [marcadas, setMarcadas] = useState(() => new Set());
  const [abierta, setAbierta] = useState("");     // número con el historial abierto
  const [asignando, setAsignando] = useState(null); // facturas que se van a asignar
  const [detalle, setDetalle] = useState(null);
  const [version, setVersion] = useState(0);

  const consultar = useCallback(async (vigente = () => true) => {
    setCargando(true);
    try { const l = await adminApi.reenvios(pass, desde, hasta); if (vigente()) { setLista(l); setError(""); } }
    catch (e) { if (vigente()) setError(mensaje(e)); }
    finally { if (vigente()) setCargando(false); }
  }, [pass, desde, hasta]);

  useEffect(() => {
    let vivo = true;
    const vigente = () => vivo;
    consultar(vigente);
    const t = setInterval(() => { if (document.visibilityState === "visible") consultar(vigente); }, 60000);
    return () => { vivo = false; clearInterval(t); };
  }, [consultar]);

  const refrescar = () => { setMarcadas(new Set()); setVersion((v) => v + 1); consultar(); cargar(); };

  const buscadas = useMemo(() => {
    const t = normText(q);
    return (lista || []).filter((x) => !t || normText([x.numero, x.cliente, x.razon_social, x.vendedor, x.placa, x.planilla, ...(x.auxiliares || [])].join(" ")).includes(t));
  }, [lista, q]);
  const filas = buscadas.filter(VISTAS.find((v) => v.id === vista).f);
  const elegidas = (lista || []).filter((x) => marcadas.has(x.numero) && x.situacion !== "resuelta");
  const marcar = (n) => setMarcadas((s) => { const c = new Set(s); if (!c.delete(n)) c.add(n); return c; });
  const sel = abierta && (lista || []).find((x) => x.numero === abierta);

  const quitar = async (x, h) => {
    if (!confirm(`¿Eliminar la factura ${x.numero} de la ruta de ${h.auxiliar} (${h.fecha}, planilla ${h.planilla || "-"})?\nQueda registrada en el historial.`)) return;
    try { await adminApi.quitarFactura(pass, h.ruta_id, x.numero); toast("Factura eliminada de la ruta", "success"); refrescar(); }
    catch (e) { toast(e.message, "error"); }
  };

  return (
    <>
      <section className="card">
        <div className="fgrid">
          <div><label htmlFor="rvDesde">Desde (fecha de la ruta)</label><input id="rvDesde" className="inp sm" type="date" value={desde} max={hasta || undefined} onChange={(e) => setDesde(e.target.value)} /></div>
          <div><label htmlFor="rvHasta">Hasta</label><input id="rvHasta" className="inp sm" type="date" value={hasta} min={desde || undefined} onChange={(e) => setHasta(e.target.value)} /></div>
          <div><label htmlFor="rvQ">Buscar</label><input id="rvQ" className="inp sm" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Factura, cliente, auxiliar, vendedor..." /></div>
          <div className="fgrid-btn"><button className="btn btn-outline btn-sm" onClick={() => { setDesde(""); setHasta(""); }}>Todas las fechas</button></div>
        </div>
      </section>

      <div className="aux-tabs">
        {VISTAS.map((v) => <button key={v.id} className={vista === v.id ? "active" : ""} onClick={() => setVista(v.id)}>{v.label} ({buscadas.filter(v.f).length})</button>)}
      </div>

      <section className="card">
        <div className="card-h"><h3>{cargando && !lista ? "Cargando..." : `${filas.length} factura(s)`}</h3>
          <button className="btn btn-xs btn-outline" disabled={cargando} onClick={() => consultar()}>⟳ Actualizar</button></div>
        <p className="hint">Toca una factura para ver qué auxiliares la han tenido, asignarla o eliminarla de una ruta.</p>
        {error && <div className="novedad rojo">⚠ {error}</div>}
        {elegidas.length > 0 && (
          <div className="rv-asignar"><b style={{ flex: 1 }}>{elegidas.length} seleccionada(s)</b>
            <button className="btn btn-sm btn-outline" onClick={() => setMarcadas(new Set())}>Quitar selección</button>
            <button className="btn btn-sm btn-primary" onClick={() => setAsignando(elegidas)}>➕ Asignar a una ruta</button></div>
        )}
        <div className="tbl-wrap"><table className="tbl tbl-click">
          <thead><tr><th></th><th>Factura</th><th>Cliente</th><th>Último auxiliar</th><th>Situación</th><th>Salidas a ruta</th><th>Tiempo en reenvío</th><th>Valor</th><th></th></tr></thead>
          <tbody>
            {filas.map((x) => {
              const ms = msDesde(x.primer_reenvio_at, x.resuelta_at);
              const pendiente = x.situacion !== "resuelta";
              return (
                <tr key={x.numero} onClick={() => setAbierta(x.numero)}>
                  <td onClick={(e) => e.stopPropagation()}>{pendiente && <input type="checkbox" className="rv-check" aria-label={"Seleccionar " + x.numero} checked={marcadas.has(x.numero)} onChange={() => marcar(x.numero)} />}</td>
                  <td className="nowrap"><button className="link" onClick={(e) => { e.stopPropagation(); setAbierta(x.numero); }}>{x.numero}</button></td>
                  <td>{x.cliente}<small className="d-block">{x.vendedor}</small></td>
                  <td>{x.auxiliar || "-"}<small className="d-block">{x.fecha} · {x.placa || "-"}</small></td>
                  <td><Situacion x={x} /></td>
                  <td><b className={x.salidas > 2 ? "rv-mucho" : ""}>{x.salidas} {x.salidas === 1 ? "vez" : "veces"}</b></td>
                  <td className="nowrap"><b className={pendiente && ms > DIA ? "rv-mucho" : ""}>{pendiente && ms > DIA && "⚠ "}{duracion(ms)}</b>
                    <small className="d-block">{pendiente ? "Sin cambio hace " + duracion(msDesde(x.ultimo_cambio_at)) : "hasta resolverse"}</small></td>
                  <td>{fmtMoney(x.valor)}</td>
                  <td onClick={(e) => e.stopPropagation()}>{pendiente && <button className="btn btn-xs btn-primary" onClick={() => setAsignando([x])}>{x.situacion === "tomada" ? "🔄 Reasignar" : "➕ Asignar"}</button>}</td>
                </tr>
              );
            })}
            {lista && !filas.length && <tr><td colSpan={9} className="empty">No hay facturas de reenvío con esos filtros</td></tr>}
          </tbody>
        </table></div>
      </section>

      {sel && <Historial pass={pass} x={sel} version={version} onClose={() => setAbierta("")} onAsignar={setAsignando} onQuitar={quitar} onDetalle={setDetalle} />}
      {asignando && <Asignar pass={pass} items={asignando} toast={toast} onClose={() => setAsignando(null)} onListo={refrescar} />}
      {detalle && <DetalleFactura pass={pass} item={detalle} onClose={() => setDetalle(null)} />}
    </>
  );
}
