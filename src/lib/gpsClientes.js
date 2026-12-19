import { useCallback, useEffect, useMemo, useState } from "react";
import { auxApi } from "./supabase.js";

/* Ubicación GPS de todos los clientes (tabla clientes_gps del servidor).
   Se guarda en el equipo para verla sin internet y se comparte entre pestañas. */
const KEY = "rl_clientes_gps";

/* Igual que norm_txt() del servidor: mayúsculas, sin tildes, sin espacios dobles */
export function normNombre(s) {
  return String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
}

const leer = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); return Array.isArray(v) ? v : []; } catch { return []; } };

let lista = leer();
let cargadoAt = 0;
let enCurso = null;
const subs = new Set();
const avisar = () => subs.forEach((fn) => fn(lista));

/* Ubicaciones puestas a mano con el puntero del mapa que aún no se han subido (sin internet o error) */
const KEY_PEND = "rl_clientes_gps_pend";
const leerPend = () => { try { const v = JSON.parse(localStorage.getItem(KEY_PEND) || "null"); return Array.isArray(v) ? v : []; } catch { return []; } };
const escribirPend = (l) => { try { localStorage.setItem(KEY_PEND, JSON.stringify(l)); } catch { /* sin espacio */ } };

/* Pone (o reemplaza) la ubicación de un cliente en la lista del equipo */
function aplicarLocal(g) {
  const k = g.nombre_norm || normNombre(g.nombre);
  const nuevo = { nombre: g.nombre, nombre_norm: k, lat: g.lat, lng: g.lng, direccion: g.direccion || "", updated_at: new Date().toISOString() };
  const i = lista.findIndex((p) => (p.nombre_norm || normNombre(p.nombre)) === k);
  lista = i >= 0 ? lista.map((p, j) => (j === i ? { ...p, ...nuevo, direccion: nuevo.direccion || p.direccion } : p)) : [...lista, nuevo];
  try { localStorage.setItem(KEY, JSON.stringify(lista)); } catch { /* sin espacio */ }
  avisar();
}

let subiendo = null;
async function subirPendientes(usuario, pin) {
  if (subiendo) return subiendo;
  subiendo = (async () => {
    const pend = leerPend();
    if (!pend.length || !navigator.onLine) return pend.length;
    const resto = [];
    for (const g of pend) {
      try { await auxApi.guardarGpsCliente(usuario, pin, g); }
      catch (e) { console.warn("GPS de cliente sin subir:", e); resto.push(g); }
    }
    // pudo entrar otra mientras se subía
    const nuevas = leerPend().filter((g) => !pend.some((x) => x.nombre_norm === g.nombre_norm && x.t === g.t));
    escribirPend([...resto.filter((g) => !nuevas.some((x) => x.nombre_norm === g.nombre_norm)), ...nuevas]);
    return resto.length + nuevas.length;
  })().finally(() => { subiendo = null; });
  return subiendo;
}

/* Guarda la ubicación de un cliente puesta con el puntero del mapa.
   Se ve de inmediato en el equipo; si no hay internet queda en cola y se sube después.
   g = { nombre, lat, lng, direccion? }. Devuelve { ok, queued, error? } */
export async function guardarGpsCliente(session, g) {
  const nombre = String(g.nombre || "").trim();
  if (!nombre) throw new Error("Falta el nombre del cliente");
  const item = { nombre, nombre_norm: normNombre(nombre), lat: Number(g.lat), lng: Number(g.lng), direccion: g.direccion || "", t: Date.now() };
  aplicarLocal(item);
  escribirPend([...leerPend().filter((x) => x.nombre_norm !== item.nombre_norm), item]);
  if (!session || !session.usuario || !navigator.onLine) return { ok: false, queued: true };
  try {
    const quedan = await subirPendientes(session.usuario, session.pin);
    const sigue = leerPend().some((x) => x.nombre_norm === item.nombre_norm);
    return sigue ? { ok: false, queued: true, error: quedan ? "no se pudo subir" : "" } : { ok: true, queued: false };
  } catch (e) { return { ok: false, queued: true, error: e.message }; }
}

async function traer(usuario, pin) {
  if (enCurso) return enCurso;
  enCurso = subirPendientes(usuario, pin).catch(() => 0)
    .then(() => auxApi.clientesGps(usuario, pin))
    .then((l) => {
      lista = (Array.isArray(l) ? l : []).filter((p) => p.lat != null && p.lng != null);
      // lo que sigue sin subir manda sobre lo del servidor
      leerPend().forEach((g) => {
        const i = lista.findIndex((p) => (p.nombre_norm || normNombre(p.nombre)) === g.nombre_norm);
        const n = { nombre: g.nombre, nombre_norm: g.nombre_norm, lat: g.lat, lng: g.lng, direccion: g.direccion };
        if (i >= 0) lista[i] = { ...lista[i], ...n }; else lista.push(n);
      });
      cargadoAt = Date.now();
      try { localStorage.setItem(KEY, JSON.stringify(lista)); } catch { /* sin espacio */ }
      avisar();
      return lista;
    })
    .finally(() => { enCurso = null; });
  return enCurso;
}

/* { lista, porNombre(nombre) → {lat,lng,...}|null, cargando, error, recargar } */
export function useClientesGps(session) {
  const [l, setL] = useState(lista);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const usuario = session && session.usuario;
  const pin = session && session.pin;

  const recargar = useCallback(async () => {
    if (!usuario || !navigator.onLine) return;
    setCargando(true);
    try { await traer(usuario, pin); setError(""); }
    catch (e) {
      const m = e.message || String(e);
      setError(/schema cache|does not exist/i.test(m)
        ? "falta ejecutar el archivo supabase/schema.sql actualizado en Supabase (SQL Editor)"
        : m);
    }
    finally { setCargando(false); }
  }, [usuario, pin]);

  useEffect(() => {
    subs.add(setL);
    // se refresca si nunca se trajo en esta sesión o tiene más de 2 minutos
    if (Date.now() - cargadoAt > 120000 || leerPend().length) recargar();
    // al volver el internet se suben las ubicaciones que quedaron en cola
    const onOnline = () => { if (leerPend().length) recargar(); };
    window.addEventListener("online", onOnline);
    return () => { subs.delete(setL); window.removeEventListener("online", onOnline); };
  }, [recargar]);

  const indice = useMemo(() => {
    const exacto = new Map();
    const nucleo = new Map(); // núcleo del nombre -> lugares (para la búsqueda aproximada)
    l.forEach((p) => {
      exacto.set(p.nombre_norm || normNombre(p.nombre), p);
      const c = nucleoNombre(p.nombre);
      if (c.length >= 3) { if (!nucleo.has(c)) nucleo.set(c, []); nucleo.get(c).push(p); }
    });
    return { exacto, nucleo };
  }, [l]);
  const porNombre = useCallback((nombre) => indice.exacto.get(normNombre(nombre)) || null, [indice]);
  // solo si hay UN lugar con ese núcleo (si hay varios no se adivina)
  const porNucleo = useCallback((nombre) => {
    const c = nucleoNombre(nombre);
    const m = c.length >= 3 ? indice.nucleo.get(c) : null;
    return m && m.length === 1 ? m[0] : null;
  }, [indice]);

  return { lista: l, porNombre, porNucleo, cargando, error, recargar };
}

/* Palabras genéricas que se quitan para comparar nombres de negocio
   ("TIENDA LA ESTACION" ~ "La Estacion", "LICORERIA FENIX" ~ "Licorera Fenix") */
const GENERICAS = new Set(("TIENDA TIENDAS ESTANCO LICORES LICORERA LICORERIA PROVISIONES ESTADERO PUNTO FRIO MINIMERCADO MINI " +
  "MERCADO MICROMERCADO SUPERMERCADO AUTOSERVICIO GRANERO KIOSKO KIOSCO MISCELANEA MISELANEA DEPOSITO MARKET BAR BILLAR " +
  "BILLARES ASADERO DISCOTECA LOCAL COMERCIAL CIGARRERIA Y DE DEL LA EL LOS LAS DONDE SAS S A").split(" "));
export function nucleoNombre(s) {
  return normNombre(s).replace(/[^A-Z0-9 ]/g, " ").split(" ").filter((w) => w && !GENERICAS.has(w)).join(" ");
}

/* GPS de un cliente. nombres = nombre del negocio (y opcionalmente la razón social); gps = useClientesGps().
   Orden: el tomado al entregar una de sus facturas, el del servidor con el mismo nombre, la referencia que trajo
   la ruta, y por último uno del servidor con nombre parecido (aprox: true, ref = nombre con que se encontró).
   Devuelve { lat, lng, aprox, ref } o null. */
export function gpsDeCliente(nombres, facturas, gps) {
  const ok = (a, b) => a != null && b != null && a !== "" && b !== "" && isFinite(a) && isFinite(b);
  const lista = (Array.isArray(nombres) ? nombres : [nombres]).filter((x) => x && String(x).trim());
  const fe = (facturas || []).find((f) => ok(f.lat, f.lng));
  if (fe) return { lat: Number(fe.lat), lng: Number(fe.lng), aprox: false };
  for (const n of lista) {
    const sv = gps && gps.porNombre ? gps.porNombre(n) : null;
    if (sv && ok(sv.lat, sv.lng)) return { lat: Number(sv.lat), lng: Number(sv.lng), aprox: false, ref: sv.nombre };
  }
  const fr = (facturas || []).find((f) => ok(f.refLat, f.refLng));
  if (fr) return { lat: Number(fr.refLat), lng: Number(fr.refLng), aprox: false };
  for (const n of lista) {
    const sv = gps && gps.porNucleo ? gps.porNucleo(n) : null;
    if (sv && ok(sv.lat, sv.lng)) return { lat: Number(sv.lat), lng: Number(sv.lng), aprox: true, ref: sv.nombre };
  }
  return null;
}
