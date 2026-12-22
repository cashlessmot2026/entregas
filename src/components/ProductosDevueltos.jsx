import { useMemo, useState } from "react";
import { useStore, useToast } from "../store.jsx";
import { money, num } from "../lib/utils.js";
import Autocomplete, { opcionesProductos, buscarProducto } from "./Autocomplete.jsx";
import ScannerModal from "./ScannerModal.jsx";

/* Recuadro "Registrar devolución parcial": producto (buscar o escanear), cantidad y valor.
   Al elegir el producto y la cantidad, el valor se calcula con el precio del catálogo (se puede corregir).
   Lo usan la factura de la ruta y las facturas fuera de picking.
   items = [{ id, nombre, cantidad, valor }] ya registrados
   onAgregar({ codigo, nombre, cantidad, valor }) devuelve false si no se pudo registrar · onQuitar(id) */
export default function ProductosDevueltos({ items, onAgregar, onQuitar, className = "" }) {
  const { state } = useStore();
  const toast = useToast();
  const [prod, setProd] = useState("");
  const [sel, setSel] = useState(null); // producto elegido de la lista (queda fijo hasta tocar "Cambiar")
  const [cant, setCant] = useState("");
  const [valor, setValor] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const opciones = useMemo(() => opcionesProductos(state.productos), [state.productos]);
  const total = items.reduce((s, d) => s + num(d.valor), 0);

  const term = prod.trim();
  const match = sel || buscarProducto(state.productos, prod);

  const elegir = (p) => {
    setSel(p);
    setProd("");
    if (p && num(cant)) setValor(String(p.valorUnitario * num(cant)));
  };
  const onProd = (v) => {
    setProd(v);
    const p = buscarProducto(state.productos, v);
    if (p && cant) setValor(String(p.valorUnitario * num(cant)));
  };
  const onCode = (code) => {
    const p = buscarProducto(state.productos, code);
    if (p) elegir(p); else onProd(code);
  };
  const onCant = (v) => {
    setCant(v);
    if (match) setValor(String(match.valorUnitario * num(v)));
  };

  const registrar = () => {
    if (!(match || term) || !num(cant)) { toast("Indica producto y cantidad a devolver", "error"); return; }
    if (!num(valor)) { toast("Digita el valor de la devolución", "error"); return; }
    const nombre = match ? match.nombre : term;
    if (onAgregar({ codigo: match ? match.codigo : "", nombre, cantidad: num(cant), valor: num(valor) }) === false) return;
    setProd(""); setSel(null); setCant(""); setValor("");
    toast("Devolución registrada: " + num(cant) + " x " + nombre, "success");
  };

  return (
    <div className={"dev-panel " + className}>
      <div className="dev-panel-title">Registrar devolución parcial</div>
      <div className="dev-panel-row">
        {sel ? (
          <div className="ac-sel">
            <span>✔ <b>{sel.nombre}</b> — {money(sel.valorUnitario)} c/u</span>
            <button type="button" className="btn btn-xs btn-outline" onClick={() => setSel(null)}>✕ Cambiar</button>
          </div>
        ) : (
          <Autocomplete value={prod} onChange={onProd} onPick={(o) => elegir(o.producto)} options={opciones} placeholder="Producto devuelto (buscar o escanear)..." />
        )}
        <button className="btn btn-sm btn-outline" onClick={() => setScanOpen(true)}>📷 Escanear</button>
        <input className="inp sm" type="number" min="1" inputMode="numeric" value={cant} onChange={(e) => onCant(e.target.value)} placeholder="Cantidad" style={{ maxWidth: 110 }} />
        <input className="inp sm" type="number" min="0" inputMode="numeric" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="Valor devuelto $" style={{ maxWidth: 150 }} />
        <button className="btn btn-sm btn-primary" onClick={registrar}>Registrar devolución</button>
      </div>
      {!sel && term && (
        <div className="dev-prod-preview">
          {match
            ? <span className="badge badge-ok">✔ {match.nombre} — {money(match.valorUnitario)} c/u</span>
            : <span className="badge badge-warn">Producto no registrado en la base de datos (se guardará con el nombre escrito)</span>}
        </div>
      )}
      {items.length > 0 && (
        <table className="doc-tbl" style={{ marginTop: 10 }}>
          <thead><tr><th>Producto</th><th>Cant.</th><th>Valor</th><th></th></tr></thead>
          <tbody>
            {items.map((d) => (
              <tr key={d.id}>
                <td>{d.nombre}</td><td>{d.cantidad}</td><td>{money(d.valor)}</td>
                <td><button className="btn btn-xs btn-danger" onClick={() => onQuitar(d.id)}>✕</button></td>
              </tr>
            ))}
            <tr className="cuadre-sum"><td colSpan={2}>Total devuelto</td><td colSpan={2}>{money(total)}</td></tr>
          </tbody>
        </table>
      )}
      <ScannerModal open={scanOpen} onClose={() => setScanOpen(false)} onCode={onCode} />
    </div>
  );
}
