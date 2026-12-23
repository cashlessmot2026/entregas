import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useStore, useToast } from "./store.jsx";
import { SECTIONS } from "./lib/constants.js";
import { buildRutaSnapshot, guardarRuta, syncPending, sincronizarAvance, auxApi } from "./lib/supabase.js";
import { getPending } from "./lib/storage.js";
import { useSeguimiento } from "./lib/seguimiento.js";
import Login from "./components/Login.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import Sidebar from "./components/Sidebar.jsx";
import Dashboard from "./sections/Dashboard.jsx";
import Entregas from "./sections/Entregas.jsx";
import Devolucion from "./sections/Devolucion.jsx";
import Cuadre from "./sections/Cuadre.jsx";
import FueraPicking from "./sections/FueraPicking.jsx";
import Clientes from "./sections/Clientes.jsx";
import Productos from "./sections/Productos.jsx";
import CalcEfectivo from "./sections/CalcEfectivo.jsx";
import Historial from "./sections/Historial.jsx";
import FacturasReenvio from "./sections/FacturasReenvio.jsx";
import Chat from "./sections/Chat.jsx";
import { iniciarChat, detenerChat, useChat, totalNoLeidos } from "./lib/chat.js";
import { esApp } from "./lib/descarga.js";

const AdminApp = lazy(() => import("./admin/AdminApp.jsx"));
const Mapas = lazy(() => import("./sections/Mapas.jsx"));

const FILTRO_INICIAL = { estado: "TODOS", entrega: "TODAS", cliente: "TODOS", vendedor: "TODOS", busqueda: "" };
const NAV_BAJA = ["dashboard", "entregas", "devolucion", "cuadre", "chat"];
const NAV_LABEL = { dashboard: "Inicio", entregas: "Facturas", devolucion: "Devol.", cuadre: "Cuadre", chat: "Chat" };

export default function App() {
  const { state, actions } = useStore();
  const toast = useToast();
  const [admin, setAdmin] = useState(() => sessionStorage.getItem("rl_admin") || "");
  const [section, setSection] = useState(() => sessionStorage.getItem("rl_section") || "dashboard");
  const [menuOpen, setMenuOpen] = useState(false);
  const [filtro, setFiltro] = useState(FILTRO_INICIAL);
  const [online, setOnline] = useState(navigator.onLine);
  const [pendientes, setPendientes] = useState(0);
  const [guardando, setGuardando] = useState(false);
  const [asignadas, setAsignadas] = useState([]); // rutas abiertas del auxiliar en Supabase
  const [buscandoRuta, setBuscandoRuta] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const skipPush = useRef(false); // true cuando el cambio vino del servidor: no se vuelve a subir

  const seguimiento = useSeguimiento(state ? state.session : { usuario: "" }, state ? state.route : {});

  // Chat entre auxiliares: consulta periódica y notificaciones mientras haya sesión de auxiliar
  const chatState = useChat();
  const chatSinLeer = totalNoLeidos(chatState);
  const chatUsuario = state && state.session.usuario;
  const chatPin = state && state.session.pin;
  useEffect(() => {
    if (chatUsuario && !admin) iniciarChat({ usuario: chatUsuario, pin: chatPin });
    else detenerChat();
  }, [chatUsuario, chatPin, admin]);

  const refreshPending = useCallback(() => getPending().then((l) => setPendientes(l.length)), []);

  // reintenta subir rutas pendientes al recuperar la conexión
  useEffect(() => {
    const trySync = async () => {
      const sent = await syncPending();
      if (sent) toast(sent + " ruta(s) pendiente(s) subidas a Supabase", "success");
      refreshPending();
    };
    const on = () => { setOnline(true); trySync(); };
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    trySync();
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, [toast, refreshPending]);

  /* Sube el avance de la ruta. Primero lo que quedó en cola: si la ruta se terminó sin internet y luego
     se reabrió, esa copia vieja no puede llegar después de los cambios nuevos. */
  const subirAvance = useCallback(async () => {
    await syncPending();
    const cola = await getPending();
    const s = stateRef.current;
    if (!s || !s.route.rutaId || cola.some((p) => p.rutaId === s.route.rutaId)) return;
    const res = await sincronizarAvance(buildRutaSnapshot(s, { cerrar: !!s.route.terminada }));
    if (res) actions.setSync({ dirty: false, ...(res.actualizado_at ? { syncedAt: res.actualizado_at } : {}), ...(res.reabierta ? { reabrir: false } : {}) });
  }, [actions]);

  /* Trae la ruta que el administrador le asignó al auxiliar (por su nombre en el archivo) */
  const buscarRutaAsignada = useCallback(async (manual = false) => {
    const s = stateRef.current;
    if (!s || !s.session.usuario || !navigator.onLine) return;
    setBuscandoRuta(true);
    try {
      const rutas = await auxApi.rutas(s.session.usuario, s.session.pin);
      setAsignadas(rutas);
      const abiertas = rutas.filter((r) => r.estado !== "cerrada");
      const local = rutas.find((r) => r.id === s.route.rutaId);
      if (local) {
        // 1) lo que quedó en cola sin subir (ruta terminada sin internet) se sube ANTES de traer nada del servidor
        await syncPending();
        if ((await getPending()).length) return;
        // 2) estado local de una versión anterior (sin marca de sincronización) o con cambios sin subir:
        //    manda lo de este equipo; el servidor nunca debe pisar trabajo que aún no subió
        if (s.route.dirty || (!s.route.syncedAt && s.facturas.length)) {
          await subirAvance();
        } else if (local.actualizado_at && local.actualizado_at !== s.route.syncedAt) {
          // otro equipo (APK o enlace web) modificó la ruta: se traen esos cambios
          skipPush.current = true;
          actions.aplicarServidor(local);
          if (s.route.syncedAt) toast("Registros actualizados desde otro dispositivo", "info");
        } else if (!s.route.terminada) {
          const n = actions.mergeAsignada(local);
          if (n) toast(n + " factura(s) nueva(s) agregadas a tu ruta", "success");
          else if (manual) toast("Tu ruta está al día", "info");
        } else if (manual) toast("Tu ruta está al día", "info");
      }
      const s2 = stateRef.current;
      if (!local || s2.route.terminada) {
        if ((!s2.facturas.length || s2.route.terminada) && abiertas.length && abiertas[0].id !== s2.route.rutaId) {
          // ruta nueva del administrador: reemplaza la anterior (si estaba terminada, ya quedó guardada)
          skipPush.current = true;
          actions.loadAsignada(abiertas[0]);
          toast("Ruta asignada cargada: " + (abiertas[0].placa || "") + " · " + abiertas[0].facturas.length + " facturas", "success");
        } else if (manual && !abiertas.length && !local) {
          toast("No tienes rutas nuevas asignadas", "info");
        }
      }
    } catch (e) {
      if (manual) toast("No se pudo consultar la ruta: " + e.message, "error");
    } finally { setBuscandoRuta(false); }
  }, [actions, toast, subirAvance]);

  /* Catálogo de productos que administra el admin (los auxiliares solo lo consultan) */
  const cargarProductos = useCallback(async () => {
    const s = stateRef.current;
    if (!s || !s.session.usuario || !navigator.onLine) return;
    try {
      const l = await auxApi.productos(s.session.usuario, s.session.pin);
      if (Array.isArray(l) && l.length) {
        actions.setProductos(l.map((p) => ({ codigo: p.codigo, nombre: p.nombre, valorUnitario: Number(p.valor_unitario) || 0, codigoBarras: p.codigo_barras || "" })));
      }
    } catch { /* sin conexión o función aún no creada en Supabase: se queda la lista del equipo */ }
  }, [actions]);

  const usuario = state && state.session.usuario;
  useEffect(() => { if (usuario) { buscarRutaAsignada(); cargarProductos(); } }, [usuario, buscarRutaAsignada, cargarProductos]);

  // mantiene este equipo al día con lo que se haya registrado desde otro (APK ↔ enlace web)
  useEffect(() => {
    if (!usuario) return;
    let n = 0;
    // la ruta cada minuto; los productos cada 5 minutos y siempre al volver a la app o recuperar internet
    const refrescar = (e) => {
      if (document.visibilityState !== "visible") return;
      buscarRutaAsignada();
      if (e || ++n % 5 === 0) cargarProductos();
    };
    const t = setInterval(() => refrescar(null), 60000);
    document.addEventListener("visibilitychange", refrescar);
    window.addEventListener("online", refrescar);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", refrescar); window.removeEventListener("online", refrescar); };
  }, [usuario, buscarRutaAsignada, cargarProductos]);

  /* Sincroniza solo los cambios de la ruta asignada (el admin los ve casi en tiempo real).
     Si la ruta ya está terminada, se reenvía completa (con firmas y fotos) para que las ediciones queden guardadas. */
  const rutaId = state && state.route.rutaId;
  const facturasSt = state && state.facturas;
  const devolucionesSt = state && state.devoluciones;
  const reenviosSt = state && state.reenvios;
  const fueraSt = state && state.fueraPicking;
  const terminada = state && state.route.terminada;
  const primera = useRef(true);
  useEffect(() => {
    if (!usuario || !rutaId) return;
    if (skipPush.current) { skipPush.current = false; primera.current = false; return; } // cambio que vino del servidor: no re-subirlo
    if (primera.current) { primera.current = false; return; } // no re-subir lo que acaba de cargarse
    if (!facturasSt || !facturasSt.some((f) => f.confirmada || f.valorFactura)) return;
    actions.setSync({ dirty: true });
    const t = setTimeout(async () => {
      const s = stateRef.current;
      if (!s || s.route.rutaId !== rutaId) return;
      await subirAvance();
    }, terminada ? 6000 : 4000);
    return () => clearTimeout(t);
  }, [usuario, rutaId, facturasSt, devolucionesSt, reenviosSt, fueraSt, terminada, actions, subirAvance]);

  const navigate = useCallback((id) => {
    setSection(id);
    sessionStorage.setItem("rl_section", id);
    setMenuOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  // al tocar una notificación del chat se abre la pestaña Chat; en el navegador, aviso dentro de la app
  useEffect(() => {
    const abrir = () => navigate("chat");
    const nuevo = (e) => {
      if (esApp() || document.hidden || !e.detail) return; // en el APK ya sale la notificación del sistema
      toast(e.detail.titulo + ": " + e.detail.cuerpo, "info");
    };
    window.addEventListener("rl-chat-abrir", abrir);
    window.addEventListener("rl-chat-nuevo", nuevo);
    return () => { window.removeEventListener("rl-chat-abrir", abrir); window.removeEventListener("rl-chat-nuevo", nuevo); };
  }, [navigate, toast]);

  if (admin) {
    return (
      <Suspense fallback={<div className="loading">Cargando panel...</div>}>
        <AdminApp pass={admin} onLogout={() => { sessionStorage.removeItem("rl_admin"); setAdmin(""); }} />
      </Suspense>
    );
  }

  if (!state) return <div className="loading">Cargando...</div>;
  if (!state.session.auxiliar || !state.session.usuario) {
    return <Login onAdmin={(p) => { sessionStorage.setItem("rl_admin", p); setAdmin(p); }} />;
  }

  const verEnRuta = (cliente) => {
    setFiltro({ ...FILTRO_INICIAL, cliente });
    navigate("entregas");
  };

  const terminarRuta = async () => {
    if (!state.facturas.length && !state.reenvios.length) { toast("No hay facturas en la ruta", "error"); return; }
    const pend = state.facturas.filter((f) => !f.confirmada).length;
    const msg = (pend ? `Hay ${pend} factura(s) sin confirmar.\n` : "") + "Se guardará la ruta tal como está. Después podrás seguir editando las facturas si lo necesitas. ¿Terminar la ruta?";
    if (!confirm(msg)) return;
    setGuardando(true);
    const snap = buildRutaSnapshot(state);
    const res = await guardarRuta(snap);
    setGuardando(false);
    skipPush.current = false;
    actions.marcarTerminada(snap.rutaId);
    if (res.ok) actions.setSync({ dirty: false, ...(res.actualizado_at ? { syncedAt: res.actualizado_at } : {}) });
    if (res.ok) toast("Ruta terminada y guardada correctamente", "success");
    else toast("Sin conexión o error con Supabase: la ruta quedó guardada en el equipo y se subirá automáticamente.", "info");
    refreshPending();
    setTimeout(() => buscarRutaAsignada(), 300);
  };

  const reabrirRuta = () => {
    if (!confirm("¿Reabrir la ruta? Quedará otra vez en curso para modificar facturas, devoluciones y fuera de picking. Cuando acabes, toca de nuevo TERMINAR RUTA.")) return;
    skipPush.current = false;
    actions.reabrirRuta();
    toast("Ruta reabierta: ya puedes hacer los cambios", "success");
  };

  /* Cambia a otra ruta de la lista. Si esa ruta ya estaba terminada, se reabre. */
  const cargarRuta = async (r) => {
    const reabrir = r.estado === "cerrada";
    const enCurso = state.facturas.length > 0 && !state.route.terminada;
    const msg = (enCurso ? "Tienes una ruta sin terminar en este equipo: se guardará su avance y podrás volver a ella desde «Otras rutas disponibles».\n" : "") +
      (reabrir ? "¿Reabrir la ruta de la planilla " + (r.planilla || "-") + " para modificarla?" : enCurso ? "¿Cambiar a la otra ruta?" : "");
    if (msg && !confirm(msg)) return;
    setGuardando(true);
    try {
      // antes de reemplazar la ruta de este equipo se sube completa (con fotos); sin internet queda en cola
      const s = stateRef.current;
      if (s.route.rutaId && (s.route.dirty || s.facturas.some((f) => f.transferenciaFoto))) {
        await guardarRuta(buildRutaSnapshot(s, { cerrar: !!s.route.terminada, completo: true }));
      }
      let ruta = r;
      await syncPending();
      try {
        const rutas = await auxApi.rutas(s.session.usuario, s.session.pin);
        setAsignadas(rutas);
        ruta = rutas.find((x) => x.id === r.id) || r;
      } catch { /* sin internet: se usa la copia que ya estaba en la lista */ }
      if ((await getPending()).some((p) => p.rutaId === r.id)) {
        toast("Esa ruta tiene cambios sin subir. Conéctate a internet e inténtalo de nuevo.", "error");
        return;
      }
      const cerrada = ruta.estado === "cerrada";
      skipPush.current = !cerrada;
      actions.loadAsignada(ruta, { reabrir: cerrada });
      toast(cerrada ? "Ruta reabierta: ya puedes hacer los cambios" : "Ruta cargada", "success");
    } finally { setGuardando(false); refreshPending(); }
  };

  const salir = () => {
    if (confirm("¿Cerrar la sesión de " + state.session.auxiliar + "? La ruta en curso se conserva en el equipo.")) actions.logout();
  };

  const current = SECTIONS.find((s) => s.id === section) || SECTIONS[0];
  const badges = { chat: chatSinLeer };
  const ofertas = asignadas.filter((r) => r.id !== state.route.rutaId);

  return (
    <div className="app">
      <Sidebar
        current={current.id}
        onNavigate={navigate}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        auxiliar={state.session.auxiliar}
        onLogout={salir}
        online={online}
        pendientes={pendientes}
        badges={badges}
      />
      <main className="main">
        <header className="topbar">
          <button className="mobile-menu-btn" onClick={() => setMenuOpen((v) => !v)} aria-label="Abrir menú">☰</button>
          <h1>{current.title}</h1>
        </header>
        <ErrorBoundary key={current.id} onReset={() => navigate("dashboard")}>
        {current.id === "dashboard" && (
          <Dashboard
            onNavigate={navigate}
            ofertas={ofertas}
            onCargar={cargarRuta}
            onReabrir={reabrirRuta}
            onActualizar={() => { buscarRutaAsignada(true); cargarProductos(); }}
            buscando={buscandoRuta}
            onTerminar={terminarRuta}
            guardando={guardando}
            seguimiento={seguimiento}
          />
        )}
        {current.id === "entregas" && <Entregas filtro={filtro} setFiltro={setFiltro} />}
        {current.id === "devolucion" && <Devolucion />}
        {current.id === "cuadre" && <Cuadre />}
        {current.id === "fuerapicking" && <FueraPicking />}
        {current.id === "clientes" && <Clientes onVerEnRuta={verEnRuta} />}
        {current.id === "productos" && <Productos />}
        {current.id === "efectivo" && <CalcEfectivo />}
        {current.id === "historial" && <Historial />}
        {current.id === "mapas" && <Suspense fallback={<div className="empty">Cargando mapas...</div>}><Mapas /></Suspense>}
        {current.id === "chat" && <Chat />}
        {current.id === "reenvios" && <FacturasReenvio onNavigate={navigate} />}
        </ErrorBoundary>
      </main>

      {/* barra inferior (celular) */}
      <nav className="bottom-nav">
        {NAV_BAJA.map((id) => {
          const s = SECTIONS.find((x) => x.id === id);
          return (
            <button key={id} className={current.id === id ? "active" : ""} onClick={() => navigate(id)}>
              <span className="ic">{s.icon}{badges[id] > 0 && <i className="nav-badge">{badges[id] > 99 ? "99+" : badges[id]}</i>}</span>{NAV_LABEL[id]}
            </button>
          );
        })}
        <button className={!NAV_BAJA.includes(current.id) ? "active" : ""} onClick={() => setMenuOpen(true)}><span className="ic">☰</span>Más</button>
      </nav>

    </div>
  );
}
