import { useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "../store.jsx";
import { compressImage } from "../lib/utils.js";
import { entregarArchivo } from "../lib/descarga.js";
import { useCerrarConAtras } from "../lib/atras.js";
import {
  GRUPO, useChat, convDe, vistaPrevia, noLeidos, marcarLeido, setAbierta, enviar,
  cargarAdjunto, adjuntoEnCache, limpiarSolicitud, pedirPermisoNotificaciones
} from "../lib/chat.js";

const MAX_DOC = 6 * 1024 * 1024;   // 6 MB
const MAX_AUDIO_SEG = 180;          // 3 minutos

const hora = (iso) => new Date(iso).toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" });
const diaDe = (iso) => {
  const d = new Date(iso), hoy = new Date();
  const ayer = new Date(); ayer.setDate(hoy.getDate() - 1);
  if (d.toDateString() === hoy.toDateString()) return "Hoy";
  if (d.toDateString() === ayer.toDateString()) return "Ayer";
  return d.toLocaleDateString("es-CO");
};
const tamano = (b) => !b ? "" : b < 1024 * 1024 ? Math.round(b / 1024) + " KB" : (b / 1024 / 1024).toFixed(1).replace(".", ",") + " MB";
const mmss = (s) => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
const inicial = (n) => String(n || "?").trim().charAt(0).toUpperCase();
const COLORES = ["#1f8a70", "#b5179e", "#d9480f", "#1c7ed6", "#5f3dc4", "#c92a2a", "#2b8a3e", "#e67700"];
const colorDe = (id) => COLORES[[...String(id || "")].reduce((s, c) => s + c.charCodeAt(0), 0) % COLORES.length];

const leerDataUrl = (file) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result));
  r.onerror = () => rej(r.error || new Error("No se pudo leer el archivo"));
  r.readAsDataURL(file);
});
const dataUrlABlob = async (d) => (await fetch(d)).blob();

export default function Chat() {
  const s = useChat();
  const [conv, setConv] = useState(null);
  const [busca, setBusca] = useState("");

  // al tocar una notificación se abre esa conversación
  useEffect(() => {
    if (s.solicitada) { setConv(s.solicitada); limpiarSolicitud(); }
  }, [s.solicitada]);
  useEffect(() => { pedirPermisoNotificaciones(); }, []);

  const conversaciones = useMemo(() => {
    const yoId = s.yo && s.yo.id;
    const ultimo = {};
    s.mensajes.forEach((m) => { if (yoId) ultimo[convDe(m, yoId)] = m; });
    const lista = [{ id: GRUPO, nombre: "Grupo de conductores", grupo: true }, ...s.contactos.map((c) => ({ id: c.id, nombre: c.nombre }))]
      .map((c) => ({ ...c, ultimo: ultimo[c.id] || null, sinLeer: noLeidos(c.id, s) }));
    const t = busca.trim().toUpperCase();
    return lista
      .filter((c) => !t || c.nombre.toUpperCase().includes(t))
      .sort((a, b) => ((b.grupo ? 1 : 0) - (a.grupo ? 1 : 0)) || (b.ultimo ? new Date(b.ultimo.creado_at) : 0) - (a.ultimo ? new Date(a.ultimo.creado_at) : 0) || a.nombre.localeCompare(b.nombre));
  }, [s, busca]);

  const actual = conv ? (conv === GRUPO ? { id: GRUPO, nombre: "Grupo de conductores", grupo: true } : s.contactos.find((c) => c.id === conv) || { id: conv, nombre: "Conductor" }) : null;

  return (
    <div className="panel chat-panel">
      <h2>💬 Chat de conductores</h2>
      <div className="chat-aviso">🔒 Solo entre auxiliares/conductores · los mensajes se borran solos a las <b>24 horas</b>.</div>
      {s.error && <div className="chat-error">⚠ {s.error}</div>}
      <input className="inp search-inp" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="🔍 Buscar conductor..." />
      <div className="chat-lista">
        {conversaciones.map((c) => (
          <button key={c.id} type="button" className="chat-item" onClick={() => setConv(c.id)}>
            <span className="chat-av" style={{ background: c.grupo ? "#2f6bff" : colorDe(c.id) }}>{c.grupo ? "👥" : inicial(c.nombre)}</span>
            <span className="chat-item-txt">
              <span className="chat-item-top">
                <b>{c.nombre}</b>
                {c.ultimo && <small className={c.sinLeer ? "nuevo" : ""}>{diaDe(c.ultimo.creado_at) === "Hoy" ? hora(c.ultimo.creado_at) : diaDe(c.ultimo.creado_at)}</small>}
              </span>
              <span className="chat-item-bot">
                <span className="chat-prev">
                  {c.ultimo
                    ? (c.grupo && c.ultimo.de_id !== (s.yo && s.yo.id) ? (c.ultimo.de_nombre || "").split(" ")[0] + ": " : c.ultimo.de_id === (s.yo && s.yo.id) ? "Tú: " : "") + vistaPrevia(c.ultimo)
                    : c.grupo ? "Todos los conductores" : "Sin mensajes"}
                </span>
                {c.sinLeer > 0 && <span className="chat-badge">{c.sinLeer}</span>}
              </span>
            </span>
          </button>
        ))}
        {!s.contactos.length && !s.error && <div className="empty">Conectando con el chat...</div>}
      </div>
      {actual && <Conversacion key={actual.id} c={actual} onClose={() => setConv(null)} />}
    </div>
  );
}

function Conversacion({ c, onClose }) {
  const s = useChat();
  const toast = useToast();
  const cerrar = useCerrarConAtras(onClose);
  const [texto, setTexto] = useState("");
  const [menu, setMenu] = useState(false);
  const [visor, setVisor] = useState(null); // mensaje de imagen abierto en grande
  const [enviando, setEnviando] = useState(false);
  const cuerpoRef = useRef(null);
  const abajoRef = useRef(true);
  const imgRef = useRef(null);
  const docRef = useRef(null);
  const yoId = s.yo && s.yo.id;

  useEffect(() => {
    setAbierta(c.id);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { setAbierta(null); document.body.style.overflow = prev; };
  }, [c.id]);

  const mensajes = useMemo(() => (yoId ? s.mensajes.filter((m) => convDe(m, yoId) === c.id) : []), [s.mensajes, yoId, c.id]);

  // baja al último mensaje si ya estaba abajo (o al abrir)
  useEffect(() => {
    const el = cuerpoRef.current;
    if (el && abajoRef.current) el.scrollTop = el.scrollHeight;
    if (!document.hidden) marcarLeido(c.id);
  }, [mensajes.length, c.id]);
  const onScroll = () => {
    const el = cuerpoRef.current;
    abajoRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const mandar = async (datos) => {
    abajoRef.current = true;
    try { await enviar(c.id, datos); return true; }
    catch (e) { toast(e.message || "No se pudo enviar el mensaje", "error"); return false; }
  };

  const enviarTexto = async () => {
    const t = texto.trim();
    if (!t || enviando) return;
    setEnviando(true);
    setTexto("");
    const ok = await mandar({ tipo: "texto", texto: t });
    if (!ok) setTexto(t);
    setEnviando(false);
  };

  const onImagenes = async (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = "";
    setMenu(false);
    for (const file of files) {
      try {
        const [adjunto, miniatura] = await Promise.all([compressImage(file, 1280, 0.72), compressImage(file, 320, 0.5)]);
        await mandar({ tipo: "imagen", adjNombre: file.name || "foto.jpg", adjMime: "image/jpeg", adjTamano: Math.round(adjunto.length * 0.75), adjunto, miniatura, texto: texto.trim() || null });
        setTexto("");
      } catch { toast("No se pudo leer la imagen " + (file.name || ""), "error"); }
    }
  };

  const onDocumentos = async (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = "";
    setMenu(false);
    for (const file of files) {
      if (file.size > MAX_DOC) { toast("«" + file.name + "» pesa " + tamano(file.size) + ": el máximo es 6 MB", "error"); continue; }
      try {
        const adjunto = await leerDataUrl(file);
        await mandar({ tipo: "documento", adjNombre: file.name || "documento", adjMime: file.type || "application/octet-stream", adjTamano: file.size, adjunto });
      } catch { toast("No se pudo leer el archivo " + (file.name || ""), "error"); }
    }
  };

  const onTecla = (e) => {
    // en computador: Enter envía, Shift+Enter hace salto de línea
    if (e.key === "Enter" && !e.shiftKey && !("ontouchstart" in window)) { e.preventDefault(); enviarTexto(); }
  };

  let diaPrevio = "";
  return (
    <div className="chat-pop" role="dialog" aria-modal="true">
      <div className="chat-box">
        <div className="chat-head">
          <button type="button" className="chat-head-btn" onClick={cerrar} aria-label="Volver">←</button>
          <span className="chat-av sm" style={{ background: c.grupo ? "#2f6bff" : colorDe(c.id) }}>{c.grupo ? "👥" : inicial(c.nombre)}</span>
          <div className="chat-head-txt">
            <b>{c.nombre}</b>
            <small>{c.grupo ? "Todos los conductores · se borra a las 24 h" : "Chat privado · se borra a las 24 h"}</small>
          </div>
          <button type="button" className="chat-head-btn" onClick={cerrar} aria-label="Cerrar">✕</button>
        </div>

        <div className="chat-body" ref={cuerpoRef} onScroll={onScroll}>
          {!mensajes.length && <div className="chat-vacio">No hay mensajes en las últimas 24 horas.<br />¡Escribe el primero!</div>}
          {mensajes.map((m) => {
            const dia = diaDe(m.creado_at);
            const sep = dia !== diaPrevio ? (diaPrevio = dia) : null;
            const mio = m.de_id === yoId;
            return (
              <div key={m.id}>
                {sep && <div className="chat-dia"><span>{sep}</span></div>}
                <div className={"chat-msg" + (mio ? " mio" : "")}>
                  <div className="chat-burbuja">
                    {c.grupo && !mio && <div className="chat-autor" style={{ color: colorDe(m.de_id) }}>{m.de_nombre}</div>}
                    {m.tipo === "imagen" && <ImagenMsg m={m} onVer={() => setVisor(m)} />}
                    {m.tipo === "documento" && <DocumentoMsg m={m} />}
                    {m.tipo === "audio" && <AudioMsg m={m} />}
                    {m.texto && <div className="chat-texto">{m.texto}</div>}
                    <div className="chat-hora">{hora(m.creado_at)}{mio && <span className="chat-check">{m.pendiente ? " 🕓" : " ✓"}</span>}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="chat-pie">
          {menu && (
            <div className="chat-menu">
              <button type="button" onClick={() => imgRef.current.click()}>🖼️ Imagen de la galería</button>
              <button type="button" onClick={() => docRef.current.click()}>📄 Documento</button>
            </div>
          )}
          <input ref={imgRef} type="file" accept="image/*" multiple hidden onChange={onImagenes} />
          <input ref={docRef} type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.ppt,.pptx,.zip,application/*,text/*" multiple hidden onChange={onDocumentos} />
          <Grabador onEnviar={mandar} ocupado={enviando} hayTexto={!!texto.trim()}>
            <button type="button" className="chat-btn-ic" onClick={() => setMenu((v) => !v)} aria-label="Adjuntar">📎</button>
            <textarea
              className="chat-inp" rows={1} value={texto} placeholder="Mensaje"
              onChange={(e) => { setTexto(e.target.value); e.target.style.height = "auto"; e.target.style.height = Math.min(e.target.scrollHeight, 120) + "px"; }}
              onKeyDown={onTecla} onFocus={() => setMenu(false)}
            />
          </Grabador>
          {texto.trim() && (
            <button type="button" className="chat-enviar" onClick={enviarTexto} disabled={enviando} aria-label="Enviar">➤</button>
          )}
        </div>
      </div>
      {visor && <VisorImagen m={visor} onClose={() => setVisor(null)} />}
    </div>
  );
}

/* Barra de escritura con el botón de micrófono: toca 🎤 para grabar, ➤ para enviar o 🗑 para cancelar */
function Grabador({ children, onEnviar, ocupado, hayTexto }) {
  const toast = useToast();
  const [grabando, setGrabando] = useState(false);
  const [seg, setSeg] = useState(0);
  const rec = useRef(null);

  useEffect(() => () => { if (rec.current) rec.current.cancelar(); }, []);

  const empezar = async () => {
    if (!navigator.mediaDevices || !window.MediaRecorder) { toast("Este equipo no permite grabar notas de voz", "error"); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { toast("Permite el uso del micrófono para grabar notas de voz", "error"); return; }
    const tipos = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
    const mime = tipos.find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || "";
    const mr = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
    const partes = [];
    const inicio = Date.now();
    let cancelado = false;
    const t = setInterval(() => {
      const s = (Date.now() - inicio) / 1000;
      setSeg(s);
      if (s >= MAX_AUDIO_SEG) mr.stop();
    }, 250);
    const fin = () => { clearInterval(t); stream.getTracks().forEach((x) => x.stop()); rec.current = null; setGrabando(false); setSeg(0); };
    mr.ondataavailable = (e) => { if (e.data && e.data.size) partes.push(e.data); };
    mr.onstop = async () => {
      const dur = Math.round((Date.now() - inicio) / 1000);
      fin();
      if (cancelado) return;
      if (dur < 1) { toast("Nota de voz muy corta", "info"); return; }
      const blob = new Blob(partes, { type: mr.mimeType || mime || "audio/webm" });
      const adjunto = await leerDataUrl(blob);
      onEnviar({ tipo: "audio", adjNombre: "nota-de-voz." + (/mp4/.test(blob.type) ? "m4a" : /ogg/.test(blob.type) ? "ogg" : "webm"), adjMime: blob.type, adjTamano: blob.size, adjDuracion: dur, adjunto });
    };
    rec.current = { detener: () => mr.state !== "inactive" && mr.stop(), cancelar: () => { cancelado = true; if (mr.state !== "inactive") mr.stop(); else fin(); } };
    mr.start(500);
    setGrabando(true);
  };

  if (grabando) {
    return (
      <div className="chat-grabando">
        <button type="button" className="chat-btn-ic" onClick={() => rec.current && rec.current.cancelar()} aria-label="Cancelar">🗑</button>
        <span className="chat-rec-dot" />
        <span className="chat-rec-t">{mmss(seg)} · grabando nota de voz</span>
        <button type="button" className="chat-enviar" onClick={() => rec.current && rec.current.detener()} aria-label="Enviar nota de voz">➤</button>
      </div>
    );
  }
  return (
    <div className="chat-escribir">
      {children}
      {!hayTexto && <button type="button" className="chat-mic" onClick={empezar} disabled={ocupado} aria-label="Grabar nota de voz">🎤</button>}
    </div>
  );
}

function ImagenMsg({ m, onVer }) {
  const src = m.miniatura || adjuntoEnCache(m.id);
  return (
    <button type="button" className="chat-img" onClick={onVer}>
      {src ? <img src={src} alt="Foto" /> : <span className="chat-img-vacia">📷 Ver foto</span>}
    </button>
  );
}

function DocumentoMsg({ m }) {
  const toast = useToast();
  const [abriendo, setAbriendo] = useState(false);
  const abrir = async () => {
    if (m.pendiente) return;
    setAbriendo(true);
    try {
      const d = await cargarAdjunto(m.id);
      await entregarArchivo(await dataUrlABlob(d), m.adj_nombre || "documento");
    } catch (e) { toast(e.message || "No se pudo abrir el documento", "error"); }
    setAbriendo(false);
  };
  const ext = String(m.adj_nombre || "").split(".").pop().toUpperCase().slice(0, 4);
  return (
    <button type="button" className="chat-doc" onClick={abrir}>
      <span className="chat-doc-ic">{ext || "DOC"}</span>
      <span className="chat-doc-txt"><b>{m.adj_nombre || "Documento"}</b><small>{tamano(m.adj_tamano)} · {abriendo ? "abriendo..." : "toca para abrir / guardar"}</small></span>
    </button>
  );
}

function AudioMsg({ m }) {
  const toast = useToast();
  const [src, setSrc] = useState(() => adjuntoEnCache(m.id));
  const [cargando, setCargando] = useState(false);
  const [auto, setAuto] = useState(false);
  const cargar = async () => {
    if (m.pendiente) return;
    setCargando(true);
    setAuto(true);
    try { setSrc(await cargarAdjunto(m.id)); }
    catch (e) { toast(e.message || "No se pudo cargar la nota de voz", "error"); }
    setCargando(false);
  };
  if (src) return <audio className="chat-audio" controls autoPlay={auto} src={src} preload="auto" />;
  return (
    <button type="button" className="chat-audio-btn" onClick={cargar} disabled={cargando}>
      <span className="chat-play">{cargando ? "⏳" : "▶"}</span>
      <span>🎤 Nota de voz{m.adj_duracion ? " · " + mmss(m.adj_duracion) : ""}</span>
    </button>
  );
}

function VisorImagen({ m, onClose }) {
  const toast = useToast();
  const cerrar = useCerrarConAtras(onClose);
  const [src, setSrc] = useState(() => adjuntoEnCache(m.id) || m.miniatura);
  const [completa, setCompleta] = useState(() => !!adjuntoEnCache(m.id));
  useEffect(() => {
    if (completa || m.pendiente) return;
    let vivo = true;
    cargarAdjunto(m.id).then((d) => { if (vivo) { setSrc(d); setCompleta(true); } }).catch((e) => toast(e.message, "error"));
    return () => { vivo = false; };
  }, [m.id, completa, m.pendiente, toast]);
  const guardar = async () => {
    try { await entregarArchivo(await dataUrlABlob(src), (m.adj_nombre || "foto").replace(/\.[^.]+$/, "") + ".jpg"); }
    catch (e) { toast(e.message || "No se pudo guardar la foto", "error"); }
  };
  return (
    <div className="chat-visor" onClick={cerrar}>
      <div className="chat-visor-bar" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="chat-head-btn" onClick={cerrar} aria-label="Cerrar">←</button>
        <span>{m.de_nombre} · {hora(m.creado_at)}</span>
        <button type="button" className="chat-head-btn" onClick={guardar} disabled={!completa} aria-label="Guardar">⬇</button>
      </div>
      {src ? <img src={src} alt="Foto" onClick={(e) => e.stopPropagation()} /> : <div className="chat-vacio">Cargando...</div>}
      {!completa && <div className="chat-visor-load">Cargando foto completa...</div>}
      {m.texto && <div className="chat-visor-txt" onClick={(e) => e.stopPropagation()}>{m.texto}</div>}
    </div>
  );
}
