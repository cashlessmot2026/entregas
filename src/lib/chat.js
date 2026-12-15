/* Chat interno entre auxiliares (grupo + privados).
   Estado compartido a nivel de módulo (como gpsClientes.js): una sola consulta periódica al servidor
   para toda la app, guardado en el equipo y notificaciones del sistema para los mensajes nuevos.
   Los mensajes duran 24 horas (el servidor los borra; aquí también se descartan). */
import { useEffect, useState } from "react";
import { auxApi } from "./supabase.js";
import { esApp } from "./descarga.js";

export const GRUPO = "grupo";
const DIA = 24 * 60 * 60 * 1000;
const MAX_CACHE = 400;

let st = { usuario: "", yo: null, mensajes: [], contactos: [], abierta: null, error: "", solicitada: null };
let pin = "";
let timer = null;
let contactosAt = 0;
let tmpN = 0;
const adjuntos = new Map();     // id -> data URL (en memoria)
const cargando = new Map();     // id -> promesa
const subs = new Set();
const emit = () => { st = { ...st }; subs.forEach((fn) => fn(st)); };

const k = (s) => "rl_chat_" + s + "_" + st.usuario;
const leerJson = (key, def) => { try { const v = JSON.parse(localStorage.getItem(key) || "null"); return v ?? def; } catch { return def; } };
const guardarJson = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* sin espacio */ } };

export function convDe(m, yoId) {
  if (!m.para_id) return GRUPO;
  return m.de_id === yoId ? m.para_id : m.de_id;
}

export function vistaPrevia(m) {
  if (m.texto) return m.texto;
  return { imagen: "📷 Foto", documento: "📄 " + (m.adj_nombre || "Documento"), audio: "🎤 Nota de voz" }[m.tipo] || "Mensaje";
}

const vigentes = (l) => l.filter((m) => m.pendiente || Date.now() - new Date(m.creado_at).getTime() < DIA);
const maxId = () => st.mensajes.reduce((mx, m) => (typeof m.id === "number" && m.id > mx ? m.id : mx), 0);

function guardarCache() {
  guardarJson(k("cache"), { yo: st.yo, contactos: st.contactos, mensajes: st.mensajes.filter((m) => !m.pendiente).slice(-MAX_CACHE) });
}

function fusionar(nuevos) {
  if (!nuevos.length) return;
  const porId = new Map(st.mensajes.filter((m) => !m.pendiente).map((m) => [m.id, m]));
  nuevos.forEach((m) => porId.set(m.id, m));
  const pendientes = st.mensajes.filter((m) => m.pendiente);
  st.mensajes = vigentes([...porId.values()].sort((a, b) => a.id - b.id)).concat(pendientes);
}

/* ---------------- Leídos ---------------- */
export function noLeidos(conv, s = st) {
  if (!s.yo) return 0;
  const hasta = leerJson("rl_chat_leido_" + s.usuario, {})[conv] || 0;
  return s.mensajes.filter((m) => !m.pendiente && m.id > hasta && m.de_id !== s.yo.id && convDe(m, s.yo.id) === conv).length;
}
export function totalNoLeidos(s = st) {
  if (!s.yo) return 0;
  const leido = leerJson("rl_chat_leido_" + s.usuario, {});
  return s.mensajes.filter((m) => !m.pendiente && m.de_id !== s.yo.id && m.id > (leido[convDe(m, s.yo.id)] || 0)).length;
}
export function marcarLeido(conv) {
  if (!st.yo) return;
  const ids = st.mensajes.filter((m) => !m.pendiente && convDe(m, st.yo.id) === conv).map((m) => m.id);
  if (!ids.length) return;
  const leido = leerJson(k("leido"), {});
  const mx = Math.max(...ids);
  if ((leido[conv] || 0) >= mx) return;
  leido[conv] = mx;
  guardarJson(k("leido"), leido);
  emit();
}

/* ---------------- Notificaciones ---------------- */
let permisoPedido = false;
let canalCreado = false;
let listenerPuesto = false;

export async function pedirPermisoNotificaciones() {
  try {
    if (esApp()) {
      const { LocalNotifications } = await import("@capacitor/local-notifications");
      if (!listenerPuesto) {
        listenerPuesto = true;
        LocalNotifications.addListener("localNotificationActionPerformed", (e) => {
          const conv = e && e.notification && e.notification.extra && e.notification.extra.conv;
          solicitarConversacion(conv || GRUPO);
        });
      }
      if (!canalCreado) {
        canalCreado = true;
        await LocalNotifications.createChannel({ id: "chat", name: "Chat de conductores", description: "Mensajes nuevos del chat", importance: 5, visibility: 1, vibration: true }).catch(() => {});
      }
      if (permisoPedido) return;
      permisoPedido = true;
      const p = await LocalNotifications.checkPermissions();
      if (p.display !== "granted") await LocalNotifications.requestPermissions();
    } else if ("Notification" in window && Notification.permission === "default" && !permisoPedido) {
      permisoPedido = true;
      await Notification.requestPermission();
    }
  } catch (e) { console.warn("Notificaciones:", e); }
}

function nombreConv(conv) {
  if (conv === GRUPO) return "Grupo de conductores";
  const c = st.contactos.find((x) => x.id === conv);
  return c ? c.nombre : "Conductor";
}

async function notificar(lista) {
  if (!lista.length) return;
  if (navigator.vibrate) try { navigator.vibrate(180); } catch { /* sin vibración */ }
  const items = lista.slice(-4).map((m) => {
    const conv = convDe(m, st.yo.id);
    const titulo = conv === GRUPO ? "👥 Grupo · " + (m.de_nombre || "") : "💬 " + (m.de_nombre || "Conductor");
    return { m, conv, titulo, cuerpo: vistaPrevia(m) };
  });
  if (lista.length > 4) {
    const conv = items[items.length - 1].conv;
    items.splice(0, items.length, { m: lista[lista.length - 1], conv, titulo: "💬 Chat de conductores", cuerpo: lista.length + " mensajes nuevos" });
  }
  // aviso dentro de la app (lo muestra App.jsx si está visible)
  window.dispatchEvent(new CustomEvent("rl-chat-nuevo", { detail: items[items.length - 1] }));
  try {
    if (esApp()) {
      const { LocalNotifications } = await import("@capacitor/local-notifications");
      await LocalNotifications.schedule({
        notifications: items.map((x) => ({
          id: Number(x.m.id) % 2147483000, title: x.titulo, body: x.cuerpo, largeBody: x.cuerpo,
          channelId: "chat", smallIcon: "ic_stat_chat", iconColor: "#2F6BFF", group: "chat",
          extra: { conv: x.conv }
        }))
      });
    } else if ("Notification" in window && Notification.permission === "granted" && document.hidden) {
      items.forEach((x) => {
        const n = new Notification(x.titulo, { body: x.cuerpo, tag: "chat-" + x.conv, icon: "./logo.png" });
        n.onclick = () => { window.focus(); solicitarConversacion(x.conv); n.close(); };
      });
    }
  } catch (e) { console.warn("No se pudo mostrar la notificación:", e); }
}

/* Pide a la app que abra una conversación (al tocar una notificación) */
export function solicitarConversacion(conv) {
  st.solicitada = conv;
  emit();
  window.dispatchEvent(new CustomEvent("rl-chat-abrir", { detail: conv }));
}
export function limpiarSolicitud() { st.solicitada = null; emit(); }

/* ---------------- Consulta periódica ---------------- */
async function consultar() {
  if (!st.usuario || !navigator.onLine) return;
  try {
    if (!st.contactos.length || Date.now() - contactosAt > 5 * 60 * 1000) {
      const c = await auxApi.chatContactos(st.usuario, pin);
      st.yo = c.yo; st.contactos = c.contactos || [];
      contactosAt = Date.now();
    }
    const desde = maxId();
    const r = await auxApi.chatMensajes(st.usuario, pin, desde);
    st.yo = r.yo;
    const nuevos = r.mensajes || [];
    const antes = st.mensajes.length;
    fusionar(nuevos);
    st.mensajes = vigentes(st.mensajes);
    st.error = "";

    // notificaciones: solo lo que llegó después de la última vez que se avisó
    const baseGuardada = localStorage.getItem(k("notif"));
    const ultimo = maxId();
    if (baseGuardada == null) {
      localStorage.setItem(k("notif"), String(ultimo)); // primera vez en este equipo: no se avisa lo viejo
    } else {
      const base = Number(baseGuardada) || 0;
      const porAvisar = nuevos.filter((m) => m.id > base && m.de_id !== st.yo.id).filter((m) => {
        const conv = convDe(m, st.yo.id);
        return document.hidden || st.abierta !== conv;
      });
      if (ultimo > base) localStorage.setItem(k("notif"), String(ultimo));
      notificar(porAvisar);
    }
    if (st.abierta && !document.hidden) marcarLeido(st.abierta);
    if (nuevos.length || st.mensajes.length !== antes) guardarCache();
    emit();
  } catch (e) {
    const m = e.message || String(e);
    st.error = /schema cache|does not exist/i.test(m)
      ? "Falta ejecutar el archivo supabase/schema.sql actualizado en Supabase (SQL Editor)."
      : m;
    emit();
  }
}

function programar() {
  clearTimeout(timer);
  if (!st.usuario) return;
  const rapido = st.abierta && !document.hidden;
  timer = setTimeout(async () => { await consultar(); programar(); }, rapido ? 3000 : 10000);
}

const onVisible = () => { if (!document.hidden) { consultar().then(programar); } };
const onOnline = () => { consultar().then(programar); };

export function iniciarChat(session) {
  const usuario = session && session.usuario;
  if (!usuario) { detenerChat(); return; }
  if (st.usuario === usuario && pin === session.pin && timer) return;
  st = { usuario, yo: null, mensajes: [], contactos: [], abierta: null, error: "", solicitada: st.solicitada };
  pin = session.pin;
  contactosAt = 0;
  adjuntos.clear();
  const cache = leerJson(k("cache"), null);
  if (cache) { st.yo = cache.yo; st.contactos = cache.contactos || []; st.mensajes = vigentes(cache.mensajes || []); }
  emit();
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", onOnline);
  pedirPermisoNotificaciones();
  consultar().then(programar);
}

export function detenerChat() {
  clearTimeout(timer); timer = null;
  document.removeEventListener("visibilitychange", onVisible);
  window.removeEventListener("online", onOnline);
  st = { usuario: "", yo: null, mensajes: [], contactos: [], abierta: null, error: "", solicitada: null };
  emit();
}

/* Conversación que se está viendo (para no avisar de ella y consultar más seguido) */
export function setAbierta(conv) {
  st.abierta = conv;
  emit();
  if (conv) { marcarLeido(conv); consultar().then(programar); } else programar();
}

/* ---------------- Enviar y adjuntos ---------------- */
export async function enviar(conv, datos) {
  if (!st.yo) throw new Error("El chat aún no se ha conectado. Revisa tu conexión a internet.");
  if (!navigator.onLine) throw new Error("Sin conexión a internet: el mensaje no se envió.");
  const para = conv === GRUPO ? null : conv;
  const tmp = {
    id: "tmp-" + (++tmpN), pendiente: true, creado_at: new Date().toISOString(), de_id: st.yo.id, de_nombre: st.yo.nombre,
    para_id: para, tipo: datos.tipo, texto: datos.texto || null, adj_nombre: datos.adjNombre || null, adj_mime: datos.adjMime || null,
    adj_tamano: datos.adjTamano || null, adj_duracion: datos.adjDuracion || null, miniatura: datos.miniatura || null
  };
  if (datos.adjunto) adjuntos.set(tmp.id, datos.adjunto);
  st.mensajes = [...st.mensajes, tmp];
  emit();
  try {
    const m = await auxApi.chatEnviar(st.usuario, pin, { ...datos, para });
    if (datos.adjunto) adjuntos.set(m.id, datos.adjunto);
    st.mensajes = st.mensajes.filter((x) => x.id !== tmp.id);
    fusionar([m]);
    guardarCache();
    marcarLeido(conv);
    emit();
    return m;
  } catch (e) {
    st.mensajes = st.mensajes.filter((x) => x.id !== tmp.id);
    emit();
    throw e;
  } finally {
    adjuntos.delete(tmp.id);
  }
}

export function adjuntoEnCache(id) { return adjuntos.get(id) || null; }

export function cargarAdjunto(id) {
  if (adjuntos.has(id)) return Promise.resolve(adjuntos.get(id));
  if (cargando.has(id)) return cargando.get(id);
  const p = auxApi.chatAdjunto(st.usuario, pin, id)
    .then((d) => { adjuntos.set(id, d); return d; })
    .finally(() => cargando.delete(id));
  cargando.set(id, p);
  return p;
}

/* ---------------- Hook ---------------- */
export function useChat() {
  const [s, setS] = useState(st);
  useEffect(() => { subs.add(setS); setS(st); return () => { subs.delete(setS); }; }, []);
  return s;
}
