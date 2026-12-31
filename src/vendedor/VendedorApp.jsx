import { useCallback, useEffect, useState } from "react";
import { vendApi, faltaSql } from "../lib/supabase.js";
import { money, todayStr } from "../lib/utils.js";
import { useCerrarConAtras } from "../lib/atras.js";
import TablaProductos from "../components/TablaProductos.jsx";

/* Página de los vendedores (/vendedores/): consulta de sus facturas organizadas por ruta. Solo lectura. */
const CLAVE = "rl_vendedor";
const BADGE = { OK: "b-green", "Dev Parcial": "b-orange", "Dev Total": "b-red", "Reenvío": "b-blue", Pendiente: "b-gray" };
const NOMBRE = { OK: "Entregada" };
const leerSesion = () => { try { return JSON.parse(localStorage.getItem(CLAVE)); } catch { return null; } };
const mensaje = (e) => (faltaSql(e) ? "El acceso de vendedores aún no está activado. Avísale al administrador."
  : /failed to fetch|networkerror|load failed/i.test(e.message || "") ? "No hay conexión con el servidor. Revisa tu internet." : e.message);
const fechaHora = (iso) => (iso ? new Date(iso).toLocaleString("es-CO", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const haceDias = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };

function Estado({ estado }) {
  return <span className={"bdg " + (BADGE[estado] || "b-gray")}>{NOMBRE[estado] || estado}</span>;
}

function LoginVendedor({ onEntrar }) {
  const [usuario, setUsuario] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [cargando, setCargando] = useState(false);

  const entrar = async (e) => {
    e.preventDefault();
    if (!usuario.trim() || pin.length !== 4) { setError("Escribe tu usuario y tu PIN de 4 dígitos"); return; }
    setCargando(true); setError("");
    try {
      const v = await vendApi.login(usuario.trim(), pin);
      onEntrar({ nombre: v.nombre, usuario: v.usuario, pin });
    } catch (err) { setError(mensaje(err)); setCargando(false); }
  };

  return (
    <div className="login-wrap">
      <div className="login-hero">
        <img src="../logo.png" alt="LICONSUMAR" className="login-logo" />
        <h1>Vendedores</h1>
        <p className="login-sub">Consulta de facturas en ruta · LICONSUMAR Del Magdalena</p>
      </div>
      <div className="login-card">
        <form onSubmit={entrar}>
          <label htmlFor="vUsuario">Usuario</label>
          <input id="vUsuario" className="inp login-inp" autoFocus autoComplete="username" autoCapitalize="none"
            value={usuario} onChange={(e) => { setUsuario(e.target.value); setError(""); }} placeholder="Tu usuario" />
          <label htmlFor="vPin" style={{ marginTop: 10 }}>PIN (4 dígitos)</label>
          <input id="vPin" className="inp login-inp login-pin" type="password" inputMode="numeric" maxLength={4} autoComplete="current-password"
            value={pin} onChange={(e) => { setPin(e.target.value.replace(/\D/g, "").slice(0, 4)); setError(""); }} placeholder="••••" />
          {error && <div className="login-error" role="alert">{error}</div>}
          <button type="submit" className="btn btn-primary login-btn" disabled={cargando}>{cargando ? "Ingresando..." : "Ver mis facturas"}</button>
        </form>
      </div>
    </div>
  );
}

function Linea({ k, v }) {
  return v === "" || v == null ? null : <div className="dt-line"><span>{k}</span><b>{v}</b></div>;
}
const siHay = (v) => (Number(v) ? money(v) : "");

function Detalle({ sesion, rutaId, numero, onClose }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const cerrar = useCerrarConAtras(onClose);

  useEffect(() => {
    let vivo = true;
    vendApi.factura(sesion.usuario, sesion.pin, rutaId, numero).then((x) => vivo && setD(x)).catch((e) => vivo && setError(mensaje(e)));
    return () => { vivo = false; };
  }, [sesion, rutaId, numero]);

  return (
    <div className="adm-modal" onClick={cerrar}>
      <div className="adm-modal-box" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="adm-modal-h">
          <div><h3>Factura {numero}</h3>{d && <Estado estado={d.estado} />}</div>
          <button className="adm-x" onClick={cerrar} aria-label="Cerrar">✕</button>
        </div>
        {error && <div className="warn">{error}</div>}
        {!d && !error && <div className="empty">Cargando detalle...</div>}
        {d && (
          <div className="dt-grid">
            <section>
              <h4>🚚 Entrega</h4>
              <Linea k="Entregador" v={d.entregador} />
              <Linea k="Vehículo (placa)" v={d.placa} />
              <Linea k="Fecha de la ruta" v={d.fecha} />
              <Linea k="Planilla" v={d.planilla} />
              <Linea k="Ruta" v={d.ruta_estado === "cerrada" ? "Terminada" : "En curso"} />
              <Linea k="Fecha y hora de entrega" v={d.confirmada ? fechaHora(d.entregada_at) : "Aún sin entregar"} />
            </section>
            <section>
              <h4>👤 Cliente</h4>
              <Linea k="Cliente" v={d.cliente} />
              <Linea k="Razón social" v={d.razon_social} />
              <Linea k="Sucursal" v={d.sucursal} />
              <Linea k="Dirección" v={d.direccion} />
              <Linea k="Barrio" v={d.barrio} />
              <Linea k="Ciudad" v={d.ciudad} />
              <Linea k="Teléfono" v={d.telefono} />
              <Linea k="Total de unidades" v={d.cantidad_inv} />
            </section>
            <TablaProductos productos={d.productos} />
            <section>
              <h4>💰 Valores y pago</h4>
              <Linea k="Valor factura" v={money(d.valor)} />
              {(Array.isArray(d.descuentos) ? d.descuentos : []).map((x, i) => <Linea key={i} k={"Descuento: " + x.concepto} v={"-" + money(x.valor)} />)}
              <Linea k="Retención" v={siHay(d.retencion)} />
              <Linea k="Saldo a favor" v={siHay(d.saldo_favor)} />
              <Linea k="Valor devuelto" v={siHay(d.valor_devuelto)} />
              {d.confirmada && <Linea k="Saldo a pagar" v={money(d.valor_pagado)} />}
              <Linea k="Forma de pago" v={d.forma_pago} />
              {String(d.forma_pago || "").startsWith("Mixta") && <Linea k="Transferencia / Efectivo" v={money(d.mixto_transferencia) + " / " + money(d.mixto_efectivo)} />}
            </section>
            <section>
              <h4>⚠️ Novedades</h4>
              <Linea k="Estado" v={NOMBRE[d.estado] || d.estado} />
              <Linea k="Causal" v={d.causal} />
              <Linea k="Observaciones" v={d.observaciones} />
              {d.obsequio && <Linea k="Combos / obsequios" v={d.obsequio_detalle || "Sí"} />}
              {d.devoluciones.length > 0 && (
                <table className="tbl tbl-s">
                  <thead><tr><th>Producto devuelto</th><th>Cant.</th><th>Valor</th></tr></thead>
                  <tbody>{d.devoluciones.map((x, i) => <tr key={i}><td>{x.producto}</td><td>{x.cantidad ?? ""}</td><td>{money(x.valor)}</td></tr>)}</tbody>
                </table>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

function Facturas({ sesion, onSalir }) {
  const [f, setF] = useState(() => ({ desde: haceDias(7), hasta: todayStr(), buscar: "" }));
  const [res, setRes] = useState(null);
  const [error, setError] = useState("");
  const [cargando, setCargando] = useState(false);
  const [sel, setSel] = useState(null);

  // vigente() evita que una respuesta vieja pise a la de los filtros actuales
  const consultar = useCallback(async (vigente = () => true) => {
    setCargando(true);
    try {
      const r = await vendApi.rutas(sesion.usuario, sesion.pin, f);
      if (vigente()) { setRes(r); setError(""); }
    } catch (e) {
      if (!vigente()) return;
      if (/PIN incorrecto/i.test(e.message || "")) onSalir(); // le cambiaron el PIN o lo desactivaron
      else setError(mensaje(e));
    } finally { if (vigente()) setCargando(false); }
  }, [sesion, f, onSalir]);

  useEffect(() => {
    let vivo = true;
    const vigente = () => vivo;
    const t = setTimeout(() => consultar(vigente), 300);
    const refrescar = () => { if (document.visibilityState === "visible") consultar(vigente); };
    const i = setInterval(refrescar, 120000);
    document.addEventListener("visibilitychange", refrescar);
    return () => { vivo = false; clearTimeout(t); clearInterval(i); document.removeEventListener("visibilitychange", refrescar); };
  }, [consultar]);

  const rango = (desde, hasta) => setF((x) => ({ ...x, desde, hasta }));
  const hoy = todayStr();
  const RAPIDOS = [["Hoy", hoy, hoy], ["7 días", haceDias(7), hoy], ["30 días", haceDias(30), hoy], ["Todas las fechas", "", ""]];
  const rutas = res ? res.rutas : [];
  const mostradas = rutas.reduce((n, r) => n + r.facturas.length, 0);

  return (
    <div className="vd">
      <header className="vd-top">
        <img src="../logo.png" alt="" />
        <div><b>{sesion.nombre}</b><small>Vendedor · solo consulta</small></div>
        <button onClick={onSalir}>Salir</button>
      </header>

      <section className="card">
        <div className="vd-filtros">
          <div><label htmlFor="vDesde">Desde</label><input id="vDesde" className="inp" type="date" value={f.desde} max={f.hasta || undefined} onChange={(e) => rango(e.target.value, f.hasta)} /></div>
          <div><label htmlFor="vHasta">Hasta</label><input id="vHasta" className="inp" type="date" value={f.hasta} min={f.desde || undefined} onChange={(e) => rango(f.desde, e.target.value)} /></div>
          <div className="vd-q"><label htmlFor="vBuscar">Buscar factura</label><input id="vBuscar" className="inp" type="search" value={f.buscar} onChange={(e) => setF((x) => ({ ...x, buscar: e.target.value }))} placeholder="🔍 Número de factura o cliente" /></div>
        </div>
        <div className="vd-rapidos">
          {RAPIDOS.map(([t, d, h]) => <button key={t} className={"btn btn-xs " + (f.desde === d && f.hasta === h ? "btn-primary" : "btn-outline")} onClick={() => rango(d, h)}>{t}</button>)}
        </div>
      </section>

      {error && <div className="card warn" role="alert">{error}</div>}
      {!res && !error && <div className="empty">Cargando tus facturas...</div>}
      {res && (
        <p className="hint" style={{ margin: "0 4px 12px" }}>
          {cargando ? "Actualizando..." : `${res.total} factura(s) en ${rutas.length} ruta(s)`}
          {mostradas < res.total && ` · se muestran las ${mostradas} más recientes: acorta el rango de fechas para ver el resto`}
        </p>
      )}
      {res && !rutas.length && !cargando && (
        <div className="card empty">
          No hay facturas tuyas con esos filtros.
          {f.buscar && (f.desde || f.hasta) && <div style={{ marginTop: 10 }}><button className="btn btn-sm btn-primary" onClick={() => rango("", "")}>Buscar en todas las fechas</button></div>}
        </div>
      )}

      {rutas.map((r, i) => {
        const c = {};
        r.facturas.forEach((x) => { c[x.estado] = (c[x.estado] || 0) + 1; });
        return (
          // con búsqueda se abren todas; si no, solo la más reciente
          <details key={r.id + (f.buscar ? "q" : "")} className="card vd-ruta" open={!!f.buscar || i === 0}>
            <summary>
              <div><h3>📅 {r.fecha || "Sin fecha"} · 🚚 {r.placa || "sin vehículo"}</h3>
                <small>Entregador: <b>{r.entregador || "-"}</b> · Planilla {r.planilla || "-"} · {r.estado === "cerrada" ? "Terminada" : "En curso"}</small></div>
              <div className="chips">{Object.entries(c).map(([k, n]) => <span key={k} className={"bdg " + (BADGE[k] || "b-gray")}>{NOMBRE[k] || k}: {n}</span>)}</div>
            </summary>
            <div className="vd-lista">
              {r.facturas.map((x) => (
                <button key={x.numero} className="vd-fac" onClick={() => setSel({ rutaId: r.id, numero: x.numero })}>
                  <div><b>{x.numero}</b><small>{x.cliente || "Sin nombre"}{x.razon_social && x.razon_social !== x.cliente ? " · " + x.razon_social : ""}</small></div>
                  <div><Estado estado={x.estado} /><b>{money(x.valor)}</b></div>
                </button>
              ))}
            </div>
          </details>
        );
      })}

      {sel && <Detalle key={sel.rutaId + sel.numero} sesion={sesion} {...sel} onClose={() => setSel(null)} />}
    </div>
  );
}

export default function VendedorApp() {
  const [sesion, setSesion] = useState(leerSesion);
  const entrar = (s) => { localStorage.setItem(CLAVE, JSON.stringify(s)); setSesion(s); };
  const salir = useCallback(() => { localStorage.removeItem(CLAVE); setSesion(null); }, []);
  return sesion ? <Facturas sesion={sesion} onSalir={salir} /> : <LoginVendedor onEntrar={entrar} />;
}
