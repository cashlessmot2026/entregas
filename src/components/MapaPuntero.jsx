import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { getPosition } from "../lib/utils.js";

const CENTRO = [11.2408, -74.199]; // Santa Marta (si no hay GPS ni ubicación guardada)
const r6 = (n) => +Number(n).toFixed(6);

const icono = L.divIcon({
  className: "mp-pin-wrap",
  html: '<div class="mp-pin"><span></span></div>',
  iconSize: [34, 40],
  iconAnchor: [17, 35]
});

/* Pequeño mapa con un puntero que se arrastra (o se pone tocando el mapa) para ubicar a un cliente.
   inicial = { lat, lng } o null; onGuardar(lat, lng) puede ser async; onCancelar opcional. */
export default function MapaPuntero({ inicial, titulo, onGuardar, onCancelar, height = 260 }) {
  const el = useRef(null);
  const map = useRef(null);
  const mk = useRef(null);
  const [pos, setPos] = useState(inicial && inicial.lat != null ? { lat: r6(inicial.lat), lng: r6(inicial.lng) } : null);
  const [grande, setGrande] = useState(false);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState("");

  const mover = (lat, lng, centrar = false, zoom) => {
    const p = { lat: r6(lat), lng: r6(lng) };
    setPos(p);
    if (!map.current) return;
    if (!mk.current) {
      mk.current = L.marker([p.lat, p.lng], { draggable: true, icon: icono, autoPan: true }).addTo(map.current);
      mk.current.on("drag", (e) => { const ll = e.target.getLatLng(); setPos({ lat: r6(ll.lat), lng: r6(ll.lng) }); });
      mk.current.on("dragend", (e) => { const ll = e.target.getLatLng(); setPos({ lat: r6(ll.lat), lng: r6(ll.lng) }); });
    } else mk.current.setLatLng([p.lat, p.lng]);
    if (centrar) map.current.setView([p.lat, p.lng], zoom || Math.max(map.current.getZoom(), 17));
  };

  const miUbicacion = async (silencioso = false) => {
    setGpsBusy(true); setAviso("");
    try {
      const p = await getPosition();
      mover(p.lat, p.lng, true, 18);
      if (!silencioso) setAviso("Puntero en tu ubicación (±" + p.precision + " m). Ajústalo si hace falta.");
    } catch (e) {
      if (!silencioso) setAviso(e.message);
    } finally { setGpsBusy(false); }
  };

  useEffect(() => {
    const ini = inicial && inicial.lat != null ? [Number(inicial.lat), Number(inicial.lng)] : null;
    map.current = L.map(el.current, { zoomControl: true }).setView(ini || CENTRO, ini ? 17 : 13);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map.current);
    map.current.on("click", (e) => mover(e.latlng.lat, e.latlng.lng));
    if (ini) mover(ini[0], ini[1]);
    else miUbicacion(true).then(() => { if (!mk.current && map.current) mover(CENTRO[0], CENTRO[1]); });
    const ro = new ResizeObserver(() => map.current && map.current.invalidateSize());
    ro.observe(el.current);
    return () => { ro.disconnect(); map.current.remove(); map.current = null; mk.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const alCentro = () => { if (map.current) { const c = map.current.getCenter(); mover(c.lat, c.lng); } };

  const guardar = async () => {
    if (!pos) return;
    setGuardando(true);
    try { await onGuardar(pos.lat, pos.lng); }
    finally { setGuardando(false); }
  };

  return (
    <div className={"mp-box" + (grande ? " grande" : "")}>
      {titulo && <div className="mp-titulo">{titulo}</div>}
      <div className="mp-ayuda">Arrastra el puntero 📍 hasta la puerta del negocio, o toca el mapa para ponerlo ahí.</div>
      <div ref={el} className="mapa-gps mp-mapa" style={{ height: grande ? undefined : height }} />
      <div className="mp-coords">
        {pos ? <>Lat <b>{pos.lat.toFixed(6)}</b> · Lng <b>{pos.lng.toFixed(6)}</b></> : <span className="muted">Buscando tu ubicación...</span>}
      </div>
      {aviso && <div className="mp-aviso">{aviso}</div>}
      <div className="mp-acciones">
        <button type="button" className="btn btn-xs btn-outline" disabled={gpsBusy} onClick={() => miUbicacion()}>{gpsBusy ? "Buscando GPS..." : "📍 Mi ubicación"}</button>
        <button type="button" className="btn btn-xs btn-outline" onClick={alCentro}>🎯 Puntero al centro</button>
        <button type="button" className="btn btn-xs btn-outline" onClick={() => setGrande((g) => !g)}>{grande ? "⤡ Achicar" : "⤢ Agrandar"}</button>
      </div>
      <div className="mp-acciones">
        <button type="button" className="btn btn-sm btn-primary" disabled={!pos || guardando} onClick={guardar}>{guardando ? "Guardando..." : "💾 Guardar ubicación del cliente"}</button>
        {onCancelar && <button type="button" className="btn btn-sm btn-outline" onClick={onCancelar}>Cancelar</button>}
      </div>
    </div>
  );
}
