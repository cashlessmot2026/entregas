import { Fragment, useCallback, useEffect, useMemo, useState, useDeferredValue } from "react";
import { useStore } from "../store.jsx";
import { normText, money, getPosition, faltaComprobante } from "../lib/utils.js";
import { facturaSaldoAPagar } from "../lib/calc.js";
import { useClientesGps, gpsDeCliente } from "../lib/gpsClientes.js";
import { barriosDeRuta, claveBarrio, ordenarPorBarrio } from "../lib/barrios.js";
import FacturaCard, { FacturaPopup } from "./FacturaCard.jsx";

const ESTADO_CHIPS = ["TODOS", "OK", "Dev Parcial", "Dev Total", "Reenvío"];
const ENTREGA_CHIPS = [
  { v: "TODAS", label: "Todas" },
  { v: "PENDIENTES", label: "Pendientes" },
  { v: "ENTREGADAS", label: "Entregadas" }
];

const sinComp = (f) => faltaComprobante({ formaPago: f.formaPago, estado: f.estado, foto: f.transferenciaFoto, enServidor: f.comprobanteServidor });

/* Distancia en metros entre dos puntos GPS (fórmula de Haversine) */
function distancia(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/* Orden de visita: parte del último cliente visitado (la entrega confirmada más reciente con GPS;
   si aún no hay, de la ubicación del celular) y va siempre al cliente pendiente más cercano.
   Al final: pendientes sin GPS (en el orden de la planilla) y luego las ya entregadas (la más reciente primero). */
function ordenarPorCercania(facturas, coordsDe, miPos) {
  const info = {};
  const entregadas = facturas.filter((f) => f.confirmada)
    .sort((a, b) => String(b.entregadaAt || "").localeCompare(String(a.entregadaAt || "")));
  let actual = null, desde = "";
  for (const f of entregadas) { const c = coordsDe(f); if (c) { actual = c; desde = "del último cliente visitado"; break; } }
  if (!actual && miPos) { actual = miPos; desde = "de tu ubicación"; }

  const pendientes = facturas.filter((f) => !f.confirmada);
  let conGps = pendientes.filter((f) => coordsDe(f));
  const sinGps = pendientes.filter((f) => !coordsDe(f));
  const orden = [];
  let pos = 0;
  while (conGps.length) {
    let mejor = 0, dMejor = Infinity;
    if (actual) {
      conGps.forEach((f, i) => { const d = distancia(actual, coordsDe(f)); if (d < dMejor) { dMejor = d; mejor = i; } });
    }
    const f = conGps[mejor];
    conGps = conGps.filter((_, i) => i !== mejor);
    const c = coordsDe(f);
    pos += 1;
    info[f.id] = { pos, dist: actual ? dMejor : null, desde, aprox: !!c.aprox };
    orden.push(f);
    actual = c;
  }
  sinGps.forEach((f) => { info[f.id] = { sinGps: true }; orden.push(f); });
  entregadas.forEach((f) => orden.push(f));
  return { orden, info };
}

function TituloBarrio({ titulo, b, elegido, onComenzar }) {
  if (titulo === "ENTREGADAS") return <div className="barrio-h hecho"><b>✔ Entregadas</b></div>;
  return (
    <div className="barrio-h">
      <div><b>🏘️ {b.nombre}</b><small>{b.ciudad ? b.ciudad + " · " : ""}{b.pendientes} pendiente(s) de {b.total}</small></div>
      {elegido ? <span className="badge badge-ok">🏁 Inicio</span>
        : <button type="button" className="btn btn-xs btn-outline" onClick={() => onComenzar(titulo)}>Comenzar aquí</button>}
    </div>
  );
}

export default function Entregas({ filtro, setFiltro }) {
  const { state } = useStore();
  const [abierta, setAbierta] = useState(null);
  const [modoOrden, setModoOrden] = useState(() => localStorage.getItem("rl_orden_ruta") || "barrio");
  // barrio por el que el auxiliar quiere comenzar (vale solo para esta ruta)
  const claveRuta = state.route.rutaId || state.route.planilla || "";
  const [inicio, setInicio] = useState(() => { try { return JSON.parse(localStorage.getItem("rl_barrio_inicio")) || {}; } catch { return {}; } });
  const barrioInicio = inicio.ruta === claveRuta ? inicio.barrio : "";
  const [miPos, setMiPos] = useState(null);
  const { facturas, devoluciones } = state;
  const busqueda = useDeferredValue(filtro.busqueda);
  const gpsSrv = useClientesGps(state.session);

  const cambiarOrden = (m) => { setModoOrden(m); localStorage.setItem("rl_orden_ruta", m); };
  const comenzarPor = (barrio) => {
    const v = { ruta: claveRuta, barrio };
    setInicio(v);
    localStorage.setItem("rl_barrio_inicio", JSON.stringify(v));
  };

  /* GPS de cada factura (el de la entrega, el registrado del cliente o uno aproximado por el nombre) */
  const { porNombre, porNucleo } = gpsSrv;
  const coords = useMemo(() => {
    const gps = { porNombre, porNucleo };
    const porCliente = {};
    facturas.forEach((f) => { const k = normText(f.cliente); (porCliente[k] = porCliente[k] || []).push(f); });
    const m = {};
    facturas.forEach((f) => {
      const propias = f.lat != null && f.lng != null && f.lat !== "" ? [f] : (porCliente[normText(f.cliente)] || [f]);
      m[f.id] = gpsDeCliente([f.cliente, f.razonSocial], propias, gps);
    });
    return m;
  }, [facturas, porNombre, porNucleo]);

  // Si todavía no hay ningún cliente visitado con GPS, se parte de la ubicación del celular
  const hayVisitadoConGps = useMemo(() => facturas.some((f) => f.confirmada && coords[f.id]), [facturas, coords]);
  useEffect(() => {
    if (modoOrden === "planilla" || hayVisitadoConGps || miPos || !facturas.length) return;
    let vivo = true;
    getPosition(8000).then((p) => { if (vivo) setMiPos(p); }).catch(() => {});
    return () => { vivo = false; };
  }, [modoOrden, hayVisitadoConGps, miPos, facturas.length]);

  const ordenado = useMemo(() => {
    if (modoOrden === "planilla") return { orden: facturas, info: {} };
    if (modoOrden === "barrio") return ordenarPorBarrio(facturas, (f) => coords[f.id], miPos, barrioInicio, distancia);
    return ordenarPorCercania(facturas, (f) => coords[f.id], miPos);
  }, [facturas, coords, miPos, modoOrden, barrioInicio]);

  const barrios = useMemo(() => barriosDeRuta(facturas), [facturas]);
  const porBarrio = useMemo(() => new Map(barrios.map((b) => [b.key, b])), [barrios]);

  const clientesRuta = useMemo(
    () => Array.from(new Set(facturas.map((f) => f.cliente.trim()).filter(Boolean))).sort(),
    [facturas]
  );
  const vendedoresRuta = useMemo(
    () => Array.from(new Set(facturas.map((f) => f.vendedor).filter(Boolean))).sort(),
    [facturas]
  );
  const facturasPorCliente = useMemo(() => {
    const m = {};
    facturas.forEach((f) => { const k = normText(f.cliente); if (k) m[k] = (m[k] || 0) + 1; });
    return m;
  }, [facturas]);

  const lista = useMemo(() => {
    let l = ordenado.orden;
    if (filtro.estado !== "TODOS") l = l.filter((f) => f.estado === filtro.estado);
    if (filtro.entrega === "PENDIENTES") l = l.filter((f) => !f.confirmada);
    if (filtro.entrega === "ENTREGADAS") l = l.filter((f) => f.confirmada);
    if (filtro.entrega === "SIN_COMPROBANTE") l = l.filter(sinComp);
    if (filtro.cliente !== "TODOS") l = l.filter((f) => normText(f.cliente) === normText(filtro.cliente));
    if (filtro.vendedor !== "TODOS") l = l.filter((f) => f.vendedor === filtro.vendedor);
    const term = normText(busqueda);
    if (term) {
      l = l.filter((f) => {
        const n = normText(f.numero);
        return n.includes(term) || n.endsWith(term) || normText(f.cliente).includes(term) || normText(f.sucursal).includes(term)
          || normText(f.barrio).includes(term) || normText(f.direccion).includes(term);
      });
    }
    return l;
  }, [ordenado, filtro, busqueda]);

  const totalLista = useMemo(() => lista.reduce((s, f) => s + facturaSaldoAPagar(f, devoluciones), 0), [lista, devoluciones]);

  const nSinComp = useMemo(() => facturas.filter(sinComp).length, [facturas]);

  const set = (patch) => setFiltro((f) => ({ ...f, ...patch }));
  const abrir = useCallback((id) => setAbierta(id), []);
  const cerrar = useCallback(() => setAbierta(null), []);
  const facAbierta = abierta ? facturas.find((f) => f.id === abierta) : null;
  const filtrarCliente = useCallback((c) => {
    setFiltro((f) => ({ ...f, cliente: c, busqueda: "" }));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [setFiltro]);
  const hayFiltros = filtro.estado !== "TODOS" || filtro.entrega !== "TODAS" || filtro.cliente !== "TODOS" || filtro.vendedor !== "TODOS" || filtro.busqueda;

  return (
    <>
      <div className="panel">
        <h2>🚚 Facturas de la ruta</h2>
        <div className="search-bar">
          <input
            className="inp search-inp"
            type="search"
            value={filtro.busqueda}
            onChange={(e) => set({ busqueda: e.target.value })}
            placeholder="🔍 Buscar por número de factura (o últimos dígitos) o cliente, barrio o dirección..."
          />
        </div>
        <div className="filters-bar">
          <select className="inp" value={filtro.cliente} onChange={(e) => set({ cliente: e.target.value })}>
            <option value="TODOS">Todos los clientes</option>
            {clientesRuta.map((c) => <option key={c} value={c}>{c} ({facturasPorCliente[normText(c)]})</option>)}
          </select>
          <select className="inp" value={filtro.vendedor} onChange={(e) => set({ vendedor: e.target.value })}>
            <option value="TODOS">Todos los vendedores</option>
            {vendedoresRuta.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
          {hayFiltros && (
            <button className="btn btn-sm btn-outline" onClick={() => setFiltro({ estado: "TODOS", entrega: "TODAS", cliente: "TODOS", vendedor: "TODOS", busqueda: "" })}>
              ✕ Quitar filtros
            </button>
          )}
        </div>
        <div className="filters-bar">
          <div className="chip-group">
            {ESTADO_CHIPS.map((e) => (
              <span key={e} className={"chip" + (filtro.estado === e ? " active" : "")} onClick={() => set({ estado: e })}>{e === "TODOS" ? "Todos" : e}</span>
            ))}
          </div>
          <div className="chip-group">
            {ENTREGA_CHIPS.map((c) => (
              <span key={c.v} className={"chip" + (filtro.entrega === c.v ? " active" : "")} onClick={() => set({ entrega: c.v })}>{c.label}</span>
            ))}
            {(nSinComp > 0 || filtro.entrega === "SIN_COMPROBANTE") && (
              <span className={"chip" + (filtro.entrega === "SIN_COMPROBANTE" ? " active" : "")} onClick={() => set({ entrega: "SIN_COMPROBANTE" })}><span className="punto-comp"><i /></span> Sin comprobante ({nSinComp})</span>
            )}
          </div>
          <div className="chip-group">
            <span className={"chip" + (modoOrden === "barrio" ? " active" : "")} onClick={() => cambiarOrden("barrio")}>🏘️ Por barrio</span>
            <span className={"chip" + (modoOrden === "cerca" ? " active" : "")} onClick={() => cambiarOrden("cerca")}>🧭 Por cercanía</span>
            <span className={"chip" + (modoOrden === "planilla" ? " active" : "")} onClick={() => cambiarOrden("planilla")}>📋 Orden de planilla</span>
          </div>
          <span className="count-lbl">{lista.length} factura(s) · {money(totalLista)} a recaudar</span>
        </div>
        {modoOrden === "barrio" && barrios.length > 1 && (
          <div className="barrio-inicio">
            <label htmlFor="barrio-inicio">🏁 Comenzar la ruta por el barrio</label>
            <select id="barrio-inicio" className="inp" value={porBarrio.has(barrioInicio) ? barrioInicio : ""} onChange={(e) => comenzarPor(e.target.value)}>
              <option value="">Automático (el más cercano)</option>
              {[...barrios].sort((a, b) => a.ciudad.localeCompare(b.ciudad) || a.nombre.localeCompare(b.nombre)).map((b) => (
                <option key={b.key} value={b.key}>{b.nombre}{b.ciudad ? " — " + b.ciudad : ""} ({b.pendientes ? b.pendientes + " pendiente" + (b.pendientes > 1 ? "s" : "") : "terminado"})</option>
              ))}
            </select>
          </div>
        )}

        {!lista.length ? (
          <div className="empty">
            {facturas.length ? "Ninguna factura coincide con la búsqueda o los filtros." : "No hay facturas. Cuando el administrador cargue tu ruta aparecerá aquí (usa «Buscar mi ruta» en el Panel general)."}
          </div>
        ) : (
          lista.map((f, i) => {
            const grupo = (x) => (x.confirmada ? "ENTREGADAS" : claveBarrio(x));
            const titulo = modoOrden === "barrio" && (!i || grupo(lista[i - 1]) !== grupo(f)) ? grupo(f) : null;
            return (
              <Fragment key={f.id}>
                {titulo && <TituloBarrio titulo={titulo} b={porBarrio.get(titulo)} elegido={titulo === barrioInicio} onComenzar={comenzarPor} />}
                <FacturaCard
                  f={f}
                  onOpen={abrir}
                  orden={ordenado.info[f.id]}
                  saldo={facturaSaldoAPagar(f, devoluciones)}
                  facturasDelCliente={facturasPorCliente[normText(f.cliente)] || 0}
                  onFiltrarCliente={filtrarCliente}
                />
              </Fragment>
            );
          })
        )}
      </div>
      {facAbierta && (
        <FacturaPopup
          f={facAbierta}
          saldo={facturaSaldoAPagar(facAbierta, devoluciones)}
          onClose={cerrar}
          onFiltrarCliente={filtrarCliente}
        />
      )}
    </>
  );
}
