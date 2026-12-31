import { useEffect, useRef, useState } from "react";
import { useStore, useToast } from "../store.jsx";
import { money, num, precioUnidad, totalesProductos } from "../lib/utils.js";
import { facturaValor } from "../lib/calc.js";
import { CAUSALES } from "../lib/constants.js";
import { useCerrarConAtras } from "../lib/atras.js";

/* El producto devuelto se reconoce por su nombre en la factura (así también viaja al servidor) */
const devDe = (devs, p) => devs.find((d) => d.descripcion === p.nombre);

/* Productos de la factura con cantidades y valores. En una Dev Parcial cada producto se puede tocar para devolverlo. */
export function ProductosFactura({ f, onFaltaDato }) {
  const { state, actions } = useStore();
  const [sel, setSel] = useState(null);
  const productos = f.productos || [];
  const parcial = f.estado === "Dev Parcial";
  const caja = useRef(null);
  // al pasar a Dev Parcial se lleva la pantalla a la lista donde se eligen los productos
  const llevar = parcial && !state.devoluciones.some((d) => d.facturaId === f.id && d.tipo === "parcial");
  useEffect(() => { if (llevar) caja.current?.scrollIntoView({ block: "center" }); }, []); // solo al aparecer
  const devs = parcial ? state.devoluciones.filter((d) => d.facturaId === f.id && d.tipo === "parcial") : [];
  const otras = devs.filter((d) => !productos.some((p) => p.nombre === d.descripcion)); // registradas antes de tener la lista de productos
  const t = totalesProductos(productos);
  const dif = Math.round(t.valor) - Math.round(facturaValor(f));
  const totalDev = devs.reduce((s, d) => s + num(d.valor), 0);

  return (
    <div ref={caja} className={"prod-fac" + (parcial ? " parcial" : "")}>
      <div className="prod-fac-h">
        <b>{parcial ? "↩️ Toca el producto que vas a devolver" : "📦 Productos de la factura"}</b>
        <span>{productos.length} producto(s) · {t.cantidad} unidades</span>
      </div>
      {productos.map((p) => {
        const d = devDe(devs, p);
        const cuerpo = (
          <>
            <span className="prod-nom"><b>{p.nombre}</b>
              <small>{p.codigo ? "Ref. " + p.codigo + " · " : ""}{p.valor ? money(precioUnidad(p)) + " c/u" : "Sin costo (degustación / obsequio)"}</small>
              {d && <small className="prod-dev">↩️ Devuelve {d.cantidad} · {money(d.valor)}</small>}
            </span>
            <span className="prod-cant">{p.cantidad}<small>und.</small></span>
            <span className="prod-val">{money(p.valor)}</span>
          </>
        );
        return parcial
          ? <button type="button" key={p.nombre} className={"prod-fila" + (d ? " dev" : "")} onClick={() => setSel(p)}>{cuerpo}</button>
          : <div key={p.nombre} className="prod-fila">{cuerpo}</div>;
      })}
      {otras.map((d) => (
        <div key={d.id} className="prod-fila dev">
          <span className="prod-nom"><b>{d.descripcion}</b><small className="prod-dev">↩️ Devolución registrada</small></span>
          <span className="prod-cant">{d.cantidad}<small>und.</small></span>
          <span className="prod-val">{money(d.valor)} <button type="button" className="btn btn-xs btn-danger" aria-label="Quitar" onClick={() => actions.deleteDevolucion(d.id)}>✕</button></span>
        </div>
      ))}
      <div className="prod-fila prod-total">
        <span className="prod-nom">Total</span><span className="prod-cant">{t.cantidad}<small>und.</small></span><span className="prod-val">{money(t.valor)}</span>
      </div>
      {parcial && totalDev > 0 && <div className="prod-nota warn">Total a devolver: <b>{money(totalDev)}</b></div>}
      {Math.abs(dif) <= 1
        ? <div className="prod-nota ok">✔ El total de los productos coincide con el valor de la factura</div>
        : <div className="prod-nota warn">⚠ Los productos suman {money(t.valor)} y la factura tiene {money(facturaValor(f))}</div>}
      {f.estado === "OK" && !f.confirmada && (
        <div className="prod-nota"><button type="button" className="btn btn-sm btn-outline" onClick={() => actions.updateFactura(f.id, { estado: "Dev Parcial" })}>↩️ Devolver productos</button></div>
      )}
      {sel && <DevolverProducto f={f} p={sel} dev={devDe(devs, sel)} otrasDev={totalDev - num(devDe(devs, sel)?.valor)} onFaltaDato={onFaltaDato} onClose={() => setSel(null)} />}
    </div>
  );
}

/* Ventana encima de la factura: referencia del producto y cantidad a devolver */
function DevolverProducto({ f, p, dev, otrasDev, onFaltaDato, onClose }) {
  const { state, actions } = useStore();
  const toast = useToast();
  const cerrar = useCerrarConAtras(onClose);
  const [cant, setCant] = useState(String(dev ? dev.cantidad : 1));
  const [causal, setCausal] = useState(f.causal || "");
  const n = num(cant);
  const invalida = n <= 0 || n > p.cantidad || !Number.isInteger(n);
  // lo que falta por devolver de la factura limita el valor (evita diferencias de $1 por redondeo)
  const valor = invalida ? 0 : Math.min(Math.round(n === p.cantidad ? p.valor : precioUnidad(p) * n), Math.max(0, facturaValor(f) - otrasDev));
  const mover = (d) => setCant(String(Math.min(p.cantidad, Math.max(1, (Number.isFinite(n) ? n : 0) + d))));

  useEffect(() => {
    const esc = (e) => { if (e.key === "Escape") cerrar(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [cerrar]);

  const guardar = () => {
    if (invalida) { toast("La cantidad debe estar entre 1 y " + p.cantidad, "error"); return; }
    if (!causal) { toast("Selecciona la causal de la devolución", "error"); return; }
    if (!f.vendedor) { onFaltaDato?.(); toast("Selecciona el vendedor (en «Datos del cliente») antes de continuar", "error"); cerrar(); return; }
    if (causal !== f.causal) actions.updateFactura(f.id, { causal });
    if (dev) actions.updateDevolucion(dev.id, { cantidad: n, valor, causal });
    else {
      actions.addDevolucion({
        tipo: "parcial", facturaId: f.id, fecha: f.fecha || state.route.fecha, placa: state.route.placa,
        cliente: f.razonSocial || f.cliente, factura: f.numero, asesor: f.vendedor, causal,
        codigoProducto: p.codigo, descripcion: p.nombre, cantidad: n, valor, firma: f.firma || null
      });
    }
    toast("Devolución registrada: " + n + " x " + p.nombre, "success");
    cerrar();
  };
  const quitar = () => { actions.deleteDevolucion(dev.id); toast("Se quitó la devolución de " + p.nombre, "info"); cerrar(); };

  return (
    <div className="modal-overlay open dev-modal" onClick={(e) => { if (e.target === e.currentTarget) cerrar(); }}>
      <div className="modal-box" role="dialog" aria-modal="true" aria-label="Devolver producto">
        <h3>↩️ Devolver producto</h3>
        <div className="dev-ref">
          <b>{p.nombre}</b>
          <span>Referencia: <b>{p.codigo || "sin código"}</b></span>
          <span>En la factura: <b>{p.cantidad}</b> und. · {money(precioUnidad(p))} c/u · {money(p.valor)}</span>
        </div>
        <label className="dev-lbl" htmlFor="dev-cant">Cantidad a devolver</label>
        <div className="dev-cant">
          <button type="button" className="btn btn-outline" onClick={() => mover(-1)} aria-label="Restar">−</button>
          <input id="dev-cant" className="inp inp-big" type="number" inputMode="numeric" min="1" max={p.cantidad} value={cant} onChange={(e) => setCant(e.target.value)} onFocus={(e) => e.target.select()} />
          <button type="button" className="btn btn-outline" onClick={() => mover(1)} aria-label="Sumar">+</button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setCant(String(p.cantidad))}>Todas ({p.cantidad})</button>
        </div>
        {cant !== "" && invalida && <div className="prod-nota warn">La cantidad debe ser un número entero entre 1 y {p.cantidad}</div>}
        <label className="dev-lbl" htmlFor="dev-causal">Causal</label>
        <select id="dev-causal" className="inp" value={causal} onChange={(e) => setCausal(e.target.value)}>
          <option value="">Seleccionar...</option>
          {CAUSALES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <div className="dev-valor"><span>Valor a devolver</span><b>{money(valor)}</b></div>
        <div className="modal-actions">
          {dev && <button type="button" className="btn btn-danger" onClick={quitar}>Quitar</button>}
          <button type="button" className="btn btn-outline" onClick={cerrar}>Cancelar</button>
          <button type="button" className="btn btn-primary" onClick={guardar}>{dev ? "Guardar cambio" : "Registrar devolución"}</button>
        </div>
      </div>
    </div>
  );
}
