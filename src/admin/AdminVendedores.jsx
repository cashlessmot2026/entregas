import { useCallback, useEffect, useState } from "react";
import { adminApi, faltaSql } from "../lib/supabase.js";
import { ENLACE_VENDEDORES } from "../lib/constants.js";

const cuando = (iso) => (iso ? new Date(iso).toLocaleString("es-CO", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "Nunca");

/* Acceso de los vendedores a su enlace de consulta. Se crean solos con el "Nombre vendedor" de las facturas. */
export default function AdminVendedores({ pass, toast }) {
  const [lista, setLista] = useState(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [pines, setPines] = useState([]); // PIN recién puestos: solo se pueden ver ahora

  const refrescar = useCallback(() => adminApi.listarVendedores(pass).then((l) => { setLista(l); setError(""); })
    .catch((e) => setError(faltaSql(e) ? "Falta ejecutar supabase/schema.sql en Supabase para activar los vendedores." : e.message)), [pass]);
  useEffect(() => { refrescar(); }, [refrescar]);

  const copiar = async (txt) => {
    try { await navigator.clipboard.writeText(txt); toast("Copiado", "success"); }
    catch { toast("No se pudo copiar: selecciona el texto y cópialo a mano", "error"); }
  };
  const datos = (p) => `Consulta de tus facturas LICONSUMAR\n${ENLACE_VENDEDORES}\nUsuario: ${p.usuario}\nPIN: ${p.pin}`;
  const recordar = (nuevos) => setPines((l) => [...l.filter((x) => !nuevos.some((n) => n.nombre === x.nombre)), ...nuevos]);

  const generar = async () => {
    setOcupado(true);
    try {
      const l = await adminApi.generarPinesVendedores(pass);
      recordar(l);
      toast(l.length + " PIN creados", "success");
      refrescar();
    } catch (e) { toast(e.message, "error"); }
    finally { setOcupado(false); }
  };

  const guardar = async (e) => {
    e.preventDefault();
    if (form.pin && form.pin.length !== 4) { toast("El PIN debe tener 4 dígitos", "error"); return; }
    setOcupado(true);
    try {
      await adminApi.guardarVendedor(pass, form);
      if (form.pin) recordar([{ nombre: form.nombre, usuario: form.usuario.trim().toLowerCase(), pin: form.pin }]);
      toast("Vendedor actualizado", "success");
      setForm(null); refrescar();
    } catch (err) { toast(err.message, "error"); }
    finally { setOcupado(false); }
  };

  const alternar = async (v) => {
    try { await adminApi.guardarVendedor(pass, { ...v, pin: "", activo: !v.activo }); refrescar(); }
    catch (e) { toast(e.message, "error"); }
  };

  const sinPin = (lista || []).filter((v) => v.activo && !v.tiene_pin).length;

  return (
    <>
      <section className="card">
        <div className="card-h"><h3>🔗 Enlace para los vendedores</h3>
          <button className="btn btn-sm btn-primary" onClick={() => copiar(ENLACE_VENDEDORES)}>📋 Copiar enlace</button></div>
        <p style={{ margin: "0 0 8px" }}><a href={ENLACE_VENDEDORES} target="_blank" rel="noreferrer">{ENLACE_VENDEDORES}</a></p>
        <p className="hint" style={{ margin: 0 }}>Cada vendedor entra con su usuario y su PIN, y ve solo sus facturas, sin poder modificar nada. Los vendedores se crean solos con el "Nombre vendedor" de las facturas.</p>
      </section>

      {pines.length > 0 && (
        <section className="card">
          <div className="card-h"><h3>🔑 PIN nuevos ({pines.length})</h3>
            <button className="btn btn-sm btn-outline" onClick={() => copiar(pines.map((p) => `${p.nombre}\nUsuario: ${p.usuario} · PIN: ${p.pin}`).join("\n\n"))}>📋 Copiar todos</button></div>
          <p className="warn">⚠ Guárdalos o envíalos ahora: al salir de esta pantalla no se pueden volver a ver (sí se pueden cambiar).</p>
          <div className="tbl-wrap"><table className="tbl">
            <thead><tr><th>Vendedor</th><th>Usuario</th><th>PIN</th><th></th></tr></thead>
            <tbody>{pines.map((p) => (
              <tr key={p.nombre}><td>{p.nombre}</td><td><b>{p.usuario}</b></td><td><b>{p.pin}</b></td>
                <td className="nowrap"><button className="btn btn-xs btn-outline" onClick={() => copiar(datos(p))}>📋 Copiar mensaje</button> <a className="btn btn-xs btn-primary" target="_blank" rel="noreferrer" href={"https://wa.me/?text=" + encodeURIComponent(datos(p))}>WhatsApp</a></td></tr>
            ))}</tbody>
          </table></div>
        </section>
      )}

      {form && (
        <section className="card">
          <div className="card-h"><h3>✏️ {form.nombre}</h3></div>
          <form onSubmit={guardar} className="aux-form">
            <div className="grid grid-2">
              <div className="field-row"><label htmlFor="vnUsuario">Usuario</label>
                <input id="vnUsuario" className="inp" required autoCapitalize="none" value={form.usuario} onChange={(e) => setForm({ ...form, usuario: e.target.value })} /></div>
              <div className="field-row"><label htmlFor="vnPin">PIN de 4 dígitos {form.tiene_pin && "(vacío = no cambiar)"}</label>
                <input id="vnPin" className="inp" inputMode="numeric" maxLength={4} value={form.pin} onChange={(e) => setForm({ ...form, pin: e.target.value.replace(/\D/g, "").slice(0, 4) })} placeholder="••••" /></div>
            </div>
            <div className="row-actions">
              <button type="button" className="btn btn-outline" onClick={() => setForm(null)}>Cancelar</button>
              <button className="btn btn-primary" disabled={ocupado}>Guardar cambios</button>
            </div>
          </form>
        </section>
      )}

      <section className="card">
        <div className="card-h"><h3>Vendedores ({lista ? lista.length : "..."})</h3>
          {sinPin > 0 && <button className="btn btn-sm btn-primary" disabled={ocupado} onClick={generar}>🔑 Crear PIN a los {sinPin} que no tienen</button>}</div>
        {error && <div className="warn">⚠ {error}</div>}
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr><th>Nombre</th><th>Usuario</th><th>Facturas</th><th>Último ingreso</th><th>Estado</th><th></th></tr></thead>
          <tbody>
            {(lista || []).map((v) => (
              <tr key={v.id}>
                <td><b>{v.nombre}</b></td><td>{v.usuario}</td><td>{v.facturas}</td><td>{cuando(v.ultimo_ingreso)}</td>
                <td><button className={"bdg " + (v.activo ? "b-green" : "b-gray")} title="Tocar para activar o desactivar" onClick={() => alternar(v)}>{v.activo ? "Activo" : "Inactivo"}</button> {!v.tiene_pin && <span className="bdg b-orange">Sin PIN</span>}</td>
                <td className="nowrap"><button className="btn btn-xs btn-outline" onClick={() => { setForm({ ...v, pin: "" }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>✏️ Usuario / PIN</button></td>
              </tr>
            ))}
            {lista && !lista.length && <tr><td colSpan={6} className="empty">Aún no hay vendedores: se crean al subir una ruta</td></tr>}
          </tbody>
        </table></div>
      </section>
    </>
  );
}
