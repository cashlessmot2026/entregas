import { money, normProductos, precioUnidad, totalesProductos } from "../lib/utils.js";

/* Productos de una factura, solo lectura (panel del administrador y página de vendedores) */
export default function TablaProductos({ productos }) {
  const l = normProductos(productos);
  if (!l.length) return null;
  const t = totalesProductos(l);
  return (
    <section className="dt-ancho">
      <h4>📦 Productos de la factura</h4>
      <div className="tbl-wrap"><table className="tbl tbl-s">
        <thead><tr><th>Producto</th><th>Cant.</th><th>Valor</th></tr></thead>
        <tbody>
          {l.map((p) => <tr key={p.nombre}><td>{p.nombre}{p.codigo && <small className="d-block">Ref. {p.codigo}</small>}</td><td>{p.cantidad}</td><td className="nowrap">{money(p.valor)}<small className="d-block">{money(precioUnidad(p))} c/u</small></td></tr>)}
          <tr><td><b>Total</b></td><td><b>{t.cantidad}</b></td><td className="nowrap"><b>{money(t.valor)}</b></td></tr>
        </tbody>
      </table></div>
    </section>
  );
}
