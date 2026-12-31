import { useEffect, useMemo, useState } from "react";
import { adminApi, faltaSql } from "../lib/supabase.js";
import { parsePlanillaExcel, descargarPlantilla } from "../lib/excel.js";
import { money, normText } from "../lib/utils.js";
import { barriosDeRuta } from "../lib/barrios.js";
import { vehiculos } from "./analytics.js";
import { Progress } from "./charts.jsx";

const ESTADO = { asignada: ["Asignada", "b-blue"], en_curso: ["En curso", "b-orange"], cerrada: ["Cerrada", "b-green"] };
const nn = (s) => normText(s).replace(/\s+/g, " ");

/* Una planilla ya cargada se reconoce por su número y vehículo aunque el archivo traiga otra fecha (hasta 15 días):
   se actualiza la que ya está en lugar de crear otra igual. Si está repetida, se completan todas. */
const DIA = 86400000;
export function rutasExistentes(rutas, existentes) {
  return rutas.flatMap((r) => {
    if (!r.planilla) return [r];
    const iguales = existentes.filter((x) => x.planilla === r.planilla && (x.placa || "") === (r.placa || "") && x.fecha &&
      (!r.fecha || Math.abs(new Date(x.fecha) - new Date(r.fecha)) <= 15 * DIA));
    return iguales.length ? iguales.map((x) => ({ ...r, fecha: x.fecha })) : [r];
  });
}

export default function AdminRutas({ pass, data, cargar, toast }) {
  const [auxs, setAuxs] = useState([]);
  const [grupos, setGrupos] = useState(null);
  const [archivo, setArchivo] = useState("");
  const [subiendo, setSubiendo] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [q, setQ] = useState("");
  const [revision, setRevision] = useState(null); // productos del archivo comparados con el catálogo

  const revisar = async (g) => {
    setRevision(null);
    // nombre -> precio (valor / unidades; el mayor si sale con varios precios, igual que en el servidor)
    const precios = new Map();
    g.forEach((x) => x.facturas.forEach((f) => f.productos.forEach((p) =>
      precios.set(p.nombre, Math.max(precios.get(p.nombre) || 0, p.cantidad ? Math.round(p.valor / p.cantidad) : 0)))));
    if (!precios.size) { setRevision({ error: "El archivo no trae la columna «Desc. item»: las facturas quedarán sin la lista de productos." }); return; }
    try {
      const l = await adminApi.revisarProductos(pass, [...precios.keys()]);
      setRevision({ total: precios.size, nuevos: l.filter((x) => !x.codigo).map((x) => ({ ...x, precio: precios.get(x.nombre) })) });
    } catch (e) {
      setRevision({ error: faltaSql(e)
        ? "Falta ejecutar supabase/schema.sql en Supabase. Si publicas ahora, las facturas quedan sin productos, dirección ni barrio (después puedes ejecutarlo y volver a subir este archivo para completarlas)."
        : "No se pudieron comparar los productos con el catálogo: " + e.message });
    }
  };

  useEffect(() => { adminApi.listarAuxiliares(pass).then(setAuxs).catch(() => {}); }, [pass, resultado]);
  const auxPorNombre = useMemo(() => new Map(auxs.map((a) => [nn(a.nombre), a])), [auxs]);

  const onFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const g = await parsePlanillaExcel(file);
      setGrupos(g); setArchivo(file.name); setResultado(null); revisar(g);
    } catch (err) { toast(err.message, "error"); }
  };

  const publicar = async () => {
    setSubiendo(true);
    try {
      const rutas = grupos.map((g) => ({
        fecha: g.route.fecha || null, placa: g.route.placa, conductor: g.route.conductor, planilla: g.route.planilla,
        facturas: g.facturas.map((f) => ({ numero: f.numero, cliente: f.cliente, sucursal: f.sucursal, vendedor: f.vendedor, fecha: f.fecha || null,
          razon_social: f.razonSocial || "", cantidad_inv: f.cantidadInv || null, valor_neto: f.valorNeto || null,
          direccion: f.direccion, barrio: f.barrio, ciudad: f.ciudad, productos: f.productos }))
      }));
      const fechas = rutas.map((r) => r.fecha).filter(Boolean).sort();
      const mover = (f, dias) => new Date(new Date(f).getTime() + dias * DIA).toISOString().slice(0, 10);
      const ya = fechas.length ? (await adminApi.dataset(pass, mover(fechas[0], -15), mover(fechas[fechas.length - 1], 15))).rutas || [] : [];
      const enviar = rutasExistentes(rutas, ya);
      const res = await adminApi.cargarRutas(pass, enviar);
      res.otra_fecha = [...new Set(enviar.filter((r) => !rutas.some((x) => x.planilla === r.planilla && x.fecha === r.fecha)).map((r) => r.planilla + " (" + r.fecha + ")"))];
      res.repetidas = [...new Set(enviar.map((r) => r.planilla).filter((p, i, l) => p && l.indexOf(p) !== i))];
      setResultado(res); setGrupos(null);
      toast(`Archivo publicado: ${res.rutas_nuevas} ruta(s) nuevas, ${res.facturas_nuevas} facturas`, "success");
      cargar();
    } catch (err) { toast("No se pudo publicar: " + err.message, "error"); }
    finally { setSubiendo(false); }
  };

  const eliminar = async (r) => {
    if (!confirm(`¿Eliminar la ruta ${r.planilla || r.placa} y todas sus facturas y devoluciones?`)) return;
    try { await adminApi.eliminarRuta(pass, r.id); toast("Ruta eliminada", "success"); cargar(); }
    catch (err) { toast(err.message, "error"); }
  };

  const rutas = useMemo(() => {
    const t = normText(q);
    return vehiculos(data)
      .filter((r) => !t || [r.placa, r.auxiliar, r.conductor, r.planilla].some((v) => normText(v).includes(t)))
      .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  }, [data, q]);

  const totalFact = grupos ? grupos.reduce((s, g) => s + g.facturas.length, 0) : 0;
  const columnas = (grupos && grupos.columnas) || [];
  const faltan = columnas.filter((c) => !c.titulo);
  const bloqueado = faltan.some((c) => c.obligatoria);
  const sinAux = grupos ? grupos.filter((g) => !auxPorNombre.has(nn(g.route.conductor))) : [];

  return (
    <>
      <section className="card">
        <div className="card-h"><h3>📥 Cargar archivo de rutas del día</h3>
          <button className="btn btn-xs btn-outline" onClick={descargarPlantilla}>⬇ Plantilla de ejemplo</button></div>
        <p className="hint">Sube el reporte "RUTA - aaaa-mm-dd.xls". Se leen: Fecha planilla, Vehículo, Nombre conductor, Nro documento, Desc. item (producto), Desc. sucursal despacho, Razón social cliente despacho, Direccion1, Barrio, Desc. ciudad, Cantidad inv., Valor neto, Nombre vendedor y Nro documento planilla.
          {" "}<b>El orden de las columnas no importa</b>: se reconocen por su título. Cada fila es un producto: la cantidad y el valor neto se suman por factura. Los productos que no estén en la pestaña Productos se agregan solos con su precio (valor neto / cantidad).
          Cada auxiliar verá su ruta automáticamente cuando su <b>nombre</b> coincida con "Nombre conductor".</p>
        <label className="dropzone">
          <input type="file" accept=".xls,.xlsx,.csv" onChange={onFile} hidden />
          <span>📄</span><b>{archivo || "Elegir archivo Excel (.xls / .xlsx / .csv)"}</b><small>Toca o arrastra el archivo aquí</small>
        </label>

        {grupos && (
          <div className="preview">
            <div className="card-h"><h3>Vista previa: {grupos.length} planilla(s) · {totalFact} facturas</h3></div>
            {!faltan.length
              ? <p className="hint">✔ Se encontraron las {columnas.length} columnas de la plantilla.</p>
              : <div className="warn">⚠ El archivo no trae {faltan.length === 1 ? "la columna" : "las columnas"}: <b>{faltan.map((c) => c.nombre).join(", ")}</b>. {bloqueado ? "Sin " + faltan.filter((c) => c.obligatoria).map((c) => c.nombre).join(", ") + " no se puede publicar." : "Si publicas así, esos datos quedan vacíos en las facturas."}</div>}
            <details className="hint"><summary>Ver qué columna del archivo se usó para cada dato</summary>
              {columnas.map((c) => <div key={c.nombre}>{c.titulo ? "✔" : "✖"} {c.nombre}{c.titulo ? (c.titulo !== c.nombre ? " ← " + c.titulo : "") : ": no está en el archivo"}</div>)}
            </details>
            <div className="tbl-wrap"><table className="tbl">
              <thead><tr><th>Fecha</th><th>Vehículo</th><th>Planilla</th><th>Conductor / Auxiliar</th><th>Facturas</th><th>Barrios</th><th>Unidades</th><th>Valor</th><th>Auxiliar</th></tr></thead>
              <tbody>{grupos.map((g) => {
                const a = auxPorNombre.get(nn(g.route.conductor));
                return (
                  <tr key={g.key}>
                    <td>{g.route.fecha}</td><td><b>{g.route.placa}</b></td><td>{g.route.planilla}</td><td>{g.route.conductor}</td>
                    <td>{g.facturas.length}</td>
                    <td>{barriosDeRuta(g.facturas).length}</td>
                    <td>{g.facturas.reduce((s, f) => s + f.cantidadInv, 0)}</td>
                    <td>{money(g.facturas.reduce((s, f) => s + f.valorFactura, 0))}</td>
                    <td>{a ? <span className="bdg b-green">✔ {a.usuario}</span> : <span className="bdg b-blue">Se creará (sin PIN)</span>}</td>
                  </tr>
                );
              })}</tbody>
            </table></div>
            <details className="hint"><summary>📋 Ver todas las columnas de cada factura ({totalFact} facturas)</summary>
              <div className="tbl-wrap tbl-archivo"><table className="tbl tbl-s">
                <thead><tr>{columnas.map((c) => <th key={c.nombre}>{c.nombre}</th>)}</tr></thead>
                <tbody>{grupos.flatMap((g) => g.facturas.flatMap((f) =>
                  (f.productos.length ? f.productos : [{ nombre: "", cantidad: f.cantidadInv, valor: f.valorNeto }]).map((p, i) => (
                    <tr key={f.numero + i}>
                      <td>{f.fecha}</td><td>{g.route.placa}</td><td>{g.route.conductor}</td><td><b>{f.numero}</b></td><td>{p.nombre || "—"}</td>
                      <td>{f.sucursal}</td><td>{f.razonSocial}</td><td>{f.direccion || "—"}</td><td>{f.barrio || "—"}</td><td>{f.ciudad || "—"}</td>
                      <td>{p.cantidad}</td><td>{money(p.valor)}</td><td>{f.vendedor}</td><td>{g.route.planilla}</td>
                    </tr>
                  ))))}</tbody>
              </table></div>
            </details>
            {revision && revision.error && <div className="warn">⚠ {revision.error}</div>}
            {revision && !revision.error && !revision.nuevos.length && <p className="hint">✔ Los {revision.total} productos del archivo ya están en la pestaña Productos.</p>}
            {revision && !revision.error && revision.nuevos.length > 0 && (
              <>
                <p className="hint">🏷️ {revision.total - revision.nuevos.length} de {revision.total} productos ya están en la pestaña Productos. Al publicar se agregarán estos {revision.nuevos.length}:</p>
                <div className="tbl-wrap"><table className="tbl tbl-s"><thead><tr><th>Producto nuevo</th><th>Precio c/u</th></tr></thead>
                  <tbody>{revision.nuevos.map((p) => <tr key={p.nombre}><td>{p.nombre}</td><td>{p.precio ? money(p.precio) : "$0 (sin costo en el archivo)"}</td></tr>)}</tbody></table></div>
              </>
            )}
            {sinAux.length > 0 && <p className="hint">ℹ {sinAux.length} conductor(es) no existen todavía: se crearán automáticamente como auxiliares con un usuario sugerido y <b>sin PIN</b>. Luego solo asígnales el PIN en <b>Auxiliares → Editar</b>.</p>}
            <div className="row-actions">
              <button className="btn btn-outline" onClick={() => setGrupos(null)}>Cancelar</button>
              <button className="btn btn-primary" disabled={subiendo || bloqueado} onClick={publicar}>{subiendo ? "Publicando..." : "🚀 Publicar rutas a los auxiliares"}</button>
            </div>
          </div>
        )}

        {resultado && (
          <div className="result">
            <b>✔ Archivo publicado</b>
            <span>{resultado.rutas_nuevas} ruta(s) nuevas · {resultado.rutas_actualizadas} actualizadas · {resultado.facturas_nuevas} facturas nuevas</span>
            {resultado.omitidas_cerradas.length > 0 && <span>Rutas ya terminadas (no se cambian sus valores): {resultado.omitidas_cerradas.join(", ")}{resultado.completadas_cerradas ? " · se agregaron los productos a " + resultado.completadas_cerradas + " factura(s)" : ""}</span>}
            {resultado.otra_fecha.length > 0 && <span>📅 Ya estaban cargadas con otra fecha y se completaron ahí: {resultado.otra_fecha.join(", ")}</span>}
            {resultado.repetidas.length > 0 && <span className="warn">⚠ Estas planillas están cargadas dos veces con fechas distintas: {resultado.repetidas.join(", ")}. Elimina abajo la que no se esté usando (0 entregas), para que no se cuenten dos veces.</span>}
            {resultado.productos_creados === undefined && <span className="warn">⚠ Las facturas quedaron SIN productos: falta ejecutar supabase/schema.sql en Supabase. Ejecútalo y vuelve a subir este archivo.</span>}
            {resultado.omitidas_cerradas.length > 0 && resultado.productos_creados !== undefined && resultado.completadas_cerradas === undefined && <span className="warn">⚠ Las rutas terminadas no recibieron los productos: ejecuta el supabase/schema.sql nuevo y vuelve a subir este archivo.</span>}
            {(resultado.productos_creados || []).length > 0 && <span>🏷️ {resultado.productos_creados.length} producto(s) agregados al catálogo: {resultado.productos_creados.map((p) => p.nombre + " (" + p.codigo + ", " + money(p.valor_unitario) + ")").join(" · ")}</span>}
            {(resultado.productos_con_precio || []).length > 0 && <span>💲 Se puso precio a {resultado.productos_con_precio.length} producto(s) que estaban en $0: {resultado.productos_con_precio.map((p) => p.nombre + " (" + money(p.valor_unitario) + ")").join(" · ")}</span>}
            {resultado.auxiliares_creados && resultado.auxiliares_creados.length > 0 && (
              <span className="warn">👤 {resultado.auxiliares_creados.length} auxiliar(es) creados automáticamente — falta asignarles el PIN en Auxiliares: {resultado.auxiliares_creados.map((a) => a.nombre + " (" + a.usuario + ")").join(" · ")}</span>
            )}
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-h"><h3>Rutas cargadas ({rutas.length})</h3>
          <input className="inp sm adm-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar placa, auxiliar, planilla..." /></div>
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr><th>Fecha</th><th>Vehículo</th><th>Planilla</th><th>Auxiliar</th><th>Estado</th><th style={{ minWidth: 150 }}>Avance</th><th></th></tr></thead>
          <tbody>
            {rutas.map((r) => {
              const e = ESTADO[r.estado] || ESTADO.asignada;
              return (
                <tr key={r.id}>
                  <td>{r.fecha}</td><td><b>{r.placa || "-"}</b></td><td>{r.planilla || "-"}</td>
                  <td>{r.auxiliar_id ? r.auxiliar : <span className="bdg b-orange">{r.conductor} (sin usuario)</span>}</td>
                  <td><span className={"bdg " + e[1]}>{e[0]}</span></td>
                  <td><Progress pct={r.pct} color={r.pct >= 100 ? "#22c55e" : "#2f6bff"} /><small>{r.hechas}/{r.total} facturas</small></td>
                  <td><button className="btn btn-xs btn-danger" onClick={() => eliminar(r)}>🗑</button></td>
                </tr>
              );
            })}
            {!rutas.length && <tr><td colSpan={7} className="empty">No hay rutas en este período</td></tr>}
          </tbody>
        </table></div>
      </section>
    </>
  );
}
