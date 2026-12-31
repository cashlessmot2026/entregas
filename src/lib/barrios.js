/* Agrupa las facturas de la ruta por barrio y arma el orden de visita. */
import { normText } from "./utils.js";

export const SIN_BARRIO = "SIN BARRIO";
const VACIAS = new Set(["de", "del", "la", "las", "el", "los", "barrio", "brr"]);

/* El reporte escribe el mismo barrio de varias formas ("BOULEVAR DE LAS ROSAS" / "BULEVAR DE LA ROSA").
   La ciudad va en la clave: hay barrios con el mismo nombre en ciudades distintas (CENTRO). */
export function claveBarrio(f) {
  const b = normText(f.barrio).replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w && !VACIAS.has(w))
    .map((w) => (/^boulevard?$|^bulevard$/.test(w) ? "bulevar" : w.length > 3 ? w.replace(/s$/, "") : w)).join(" ");
  const c = normText(f.ciudad).replace(/\s+/g, " ");
  return (c || "-") + "|" + (b || "-");
}

/* [{ key, nombre, ciudad, total, pendientes }] en el orden de la planilla */
export function barriosDeRuta(facturas) {
  const m = new Map();
  facturas.forEach((f) => {
    const key = claveBarrio(f);
    if (!m.has(key)) m.set(key, { key, nombre: String(f.barrio || "").trim().toUpperCase() || SIN_BARRIO, ciudad: String(f.ciudad || "").trim(), total: 0, pendientes: 0 });
    const g = m.get(key);
    g.total += 1;
    if (!f.confirmada) g.pendientes += 1;
  });
  return [...m.values()];
}

/* Orden de visita por barrio: todas las facturas pendientes de un barrio quedan juntas.
   Primer barrio: el que eligió el auxiliar; si no eligió (o ya lo terminó), el de la última entrega si le queda algo;
   si no, el más cercano. Después siempre el barrio más cercano al último punto. Los que no tienen
   ningún cliente con GPS van después, primero los de la misma ciudad, en el orden de la planilla.
   Dentro del barrio se va al cliente más cercano; los que no tienen GPS van juntos por cliente.
   Al final quedan las entregadas (la más reciente primero). */
export function ordenarPorBarrio(facturas, coordsDe, miPos, inicio, distancia) {
  const info = {};
  const entregadas = facturas.filter((f) => f.confirmada)
    .sort((a, b) => String(b.entregadaAt || "").localeCompare(String(a.entregadaAt || "")));
  let actual = null, desde = "";
  for (const f of entregadas) { const c = coordsDe(f); if (c) { actual = c; desde = "del último cliente visitado"; break; } }
  if (!actual && miPos) { actual = miPos; desde = "de tu ubicación"; }

  const grupos = new Map();
  facturas.forEach((f) => {
    if (f.confirmada) return;
    const k = claveBarrio(f);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(f);
  });

  const ultimo = entregadas.length ? claveBarrio(entregadas[0]) : "";
  let ciudad = ultimo ? ultimo.split("|")[0] : "";
  const siguiente = (primero) => {
    if (primero && grupos.has(inicio)) return inicio;
    if (primero && grupos.has(ultimo)) return ultimo;
    let mejor = null, dMejor = Infinity;
    if (actual) {
      grupos.forEach((l, k) => l.forEach((f) => { const c = coordsDe(f); if (!c) return; const d = distancia(actual, c); if (d < dMejor) { dMejor = d; mejor = k; } }));
    }
    const claves = [...grupos.keys()];
    return mejor || claves.find((k) => k.split("|")[0] === ciudad) || claves[0];
  };

  const orden = [];
  let pos = 0;
  while (grupos.size) {
    const k = siguiente(!pos);
    let conGps = grupos.get(k).filter((f) => coordsDe(f));
    const sinGps = grupos.get(k).filter((f) => !coordsDe(f));
    grupos.delete(k);
    ciudad = k.split("|")[0];
    while (conGps.length) {
      let i = 0, d = Infinity;
      if (actual) conGps.forEach((f, j) => { const x = distancia(actual, coordsDe(f)); if (x < d) { d = x; i = j; } });
      const f = conGps[i], c = coordsDe(f);
      conGps = conGps.filter((_, j) => j !== i);
      info[f.id] = { pos: ++pos, dist: actual ? d : null, desde, aprox: !!c.aprox };
      orden.push(f);
      actual = c;
    }
    const porCliente = new Map();
    sinGps.forEach((f) => { const n = normText(f.cliente); if (!porCliente.has(n)) porCliente.set(n, []); porCliente.get(n).push(f); });
    [...porCliente.values()].flat().forEach((f) => { info[f.id] = { pos: ++pos, dist: null, desde, aprox: false }; orden.push(f); });
  }
  entregadas.forEach((f) => orden.push(f));
  return { orden, info };
}
