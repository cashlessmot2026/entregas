/* Acceso a Supabase. Las tablas no son accesibles con la llave pública: todo pasa por funciones
   RPC que validan en el servidor la contraseña del admin o el usuario + PIN del auxiliar.
   Si al guardar la ruta no hay internet, queda en cola (IndexedDB) y se reintenta sola. */
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./constants.js";
import { computeCuadre, efectivoContado, facturaValor, facturaTotalDescuentos, facturaDevParcialValor, facturaSaldoAPagar } from "./calc.js";
import { getPending, setPending } from "./storage.js";
import { normReenvio, normFuera } from "./utils.js";

let clientPromise = null;
function getClient() {
  if (!clientPromise) {
    clientPromise = import("@supabase/supabase-js").then(({ createClient }) =>
      createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } }));
  }
  return clientPromise;
}

async function rpc(fn, args) {
  const supa = await getClient();
  const { data, error } = await supa.rpc(fn, args);
  if (error) throw new Error(error.message || "Error de conexión con Supabase");
  return data;
}

export function newUuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/* ---------------- ADMINISTRADOR ---------------- */
export const adminApi = {
  login: (pass) => rpc("admin_login", { p_pass: pass }),
  cambiarPass: (pass, nueva) => rpc("admin_cambiar_pass", { p_pass: pass, p_nueva: nueva }),
  getAjustes: (pass) => rpc("admin_get_ajustes", { p_pass: pass }),
  setAjustes: (pass, data) => rpc("admin_set_ajustes", { p_pass: pass, p_data: data }),
  dataset: (pass, desde, hasta) => rpc("admin_dataset", { p_pass: pass, p_desde: desde || null, p_hasta: hasta || null }),
  cargarRutas: (pass, rutas) => rpc("admin_cargar_rutas", { p_pass: pass, p_rutas: rutas }),
  eliminarRuta: (pass, id) => rpc("admin_eliminar_ruta", { p_pass: pass, p_id: id }),
  listarAuxiliares: (pass) => rpc("admin_listar_auxiliares", { p_pass: pass }),
  guardarAuxiliar: (pass, a) => rpc("admin_guardar_auxiliar", {
    p_pass: pass, p_id: a.id || null, p_nombre: a.nombre, p_usuario: a.usuario,
    p_pin: a.pin || "", p_telefono: a.telefono || "", p_activo: a.activo !== false
  }),
  importarAuxiliares: (pass, items) => rpc("admin_importar_auxiliares", { p_pass: pass, p_items: items }),
  eliminarAuxiliar: (pass, id) => rpc("admin_eliminar_auxiliar", { p_pass: pass, p_id: id }),
  facturas: (pass, f, limit = 200, offset = 0) => rpc("admin_facturas", {
    p_pass: pass, p_desde: f.desde || null, p_hasta: f.hasta || null, p_numero: f.numero || "", p_conductor: f.conductor || "",
    p_placa: f.placa || "", p_cliente: f.cliente || "", p_estado: f.estado || "", p_limit: limit, p_offset: offset
  }),
  facturaDetalle: (pass, rutaId, numero) => rpc("admin_factura_detalle", { p_pass: pass, p_ruta_id: rutaId, p_numero: numero }),
  ubicaciones: (pass, minutos = 30) => rpc("admin_ubicaciones", { p_pass: pass, p_minutos: minutos }),
  auxiliarDetalle: (pass, auxId) => rpc("admin_auxiliar_detalle", { p_pass: pass, p_aux_id: auxId }),
  rutaFotos: (pass, rutaId) => rpc("admin_ruta_fotos", { p_pass: pass, p_ruta_id: rutaId }),
  clientesGps: (pass) => rpc("admin_clientes_gps", { p_pass: pass }),
  productos: (pass) => rpc("admin_productos", { p_pass: pass }),
  guardarProducto: (pass, codigoAnt, p) => rpc("admin_guardar_producto", {
    p_pass: pass, p_codigo_ant: codigoAnt || "", p_codigo: p.codigo || "", p_nombre: p.nombre,
    p_valor: Number(p.valorUnitario) || 0, p_barras: p.codigoBarras || ""
  }),
  eliminarProducto: (pass, codigo) => rpc("admin_eliminar_producto", { p_pass: pass, p_codigo: codigo }),
  importarProductos: (pass, items) => rpc("admin_importar_productos", { p_pass: pass, p_items: items }),
  reenvios: (pass, desde, hasta) => rpc("admin_reenvios", { p_pass: pass, p_desde: desde || null, p_hasta: hasta || null }),
  reenvioHistorial: (pass, numero) => rpc("admin_reenvio_historial", { p_pass: pass, p_numero: numero }),
  rutasAbiertas: (pass) => rpc("admin_rutas_abiertas", { p_pass: pass }),
  asignarReenvio: (pass, numero, rutaDestino, reasignar) => rpc("admin_asignar_reenvio", {
    p_pass: pass, p_numero: numero, p_ruta_destino: rutaDestino, p_reasignar: !!reasignar
  }),
  revisarProductos: (pass, nombres) => rpc("admin_revisar_productos", { p_pass: pass, p_nombres: nombres }),
  quitarFactura: (pass, rutaId, numero) => rpc("admin_quitar_factura", { p_pass: pass, p_ruta_id: rutaId, p_numero: numero }),
  listarVendedores: (pass) => rpc("admin_listar_vendedores", { p_pass: pass }),
  guardarVendedor: (pass, v) => rpc("admin_guardar_vendedor", { p_pass: pass, p_id: v.id, p_usuario: v.usuario, p_pin: v.pin || "", p_activo: v.activo !== false }),
  generarPinesVendedores: (pass) => rpc("admin_generar_pines_vendedores", { p_pass: pass })
};

/* ---------------- VENDEDOR (solo lectura de sus facturas) ---------------- */
export const vendApi = {
  login: (usuario, pin) => rpc("vend_login", { p_usuario: usuario, p_pin: pin }),
  rutas: (usuario, pin, f) => rpc("vend_rutas", { p_usuario: usuario, p_pin: pin, p_desde: f.desde || null, p_hasta: f.hasta || null, p_buscar: f.buscar || "" }),
  factura: (usuario, pin, rutaId, numero) => rpc("vend_factura", { p_usuario: usuario, p_pin: pin, p_ruta_id: rutaId, p_numero: numero })
};

/* La función existe en schema.sql pero todavía no se ha ejecutado en Supabase */
export const faltaSql = (e) => /could not find the function|schema cache/i.test((e && e.message) || "");

/* ---------------- AUXILIAR ---------------- */
/* La misma factura puede estar en dos rutas del auxiliar (ej. la planilla se subió dos veces con fechas distintas, una sin
   productos): la que no tiene productos toma los datos del archivo de la que sí. No toca valores, estados ni entregas. */
export function completarEntreRutas(rutas) {
  if (!Array.isArray(rutas)) return rutas;
  const tiene = (f) => Array.isArray(f.productos) && f.productos.length > 0;
  const completas = new Map();
  rutas.forEach((r) => (r.facturas || []).forEach((f) => { if (tiene(f)) completas.set(String(f.numero), f); }));
  if (!completas.size) return rutas;
  return rutas.map((r) => ({
    ...r,
    facturas: (r.facturas || []).map((f) => {
      const c = !tiene(f) && completas.get(String(f.numero));
      return c ? { ...f, productos: c.productos, direccion: f.direccion || c.direccion, barrio: f.barrio || c.barrio, ciudad: f.ciudad || c.ciudad } : f;
    })
  }));
}

export const auxApi = {
  login: (usuario, pin) => rpc("aux_login", { p_usuario: usuario, p_pin: pin }),
  rutas: (usuario, pin) => rpc("aux_rutas", { p_usuario: usuario, p_pin: pin }).then(completarEntreRutas),
  historial: (usuario, pin) => rpc("aux_historial", { p_usuario: usuario, p_pin: pin, p_limit: 120 }),
  rutaFotos: (usuario, pin, rutaId) => rpc("aux_ruta_fotos", { p_usuario: usuario, p_pin: pin, p_ruta_id: rutaId }),
  reenviosDisponibles: (usuario, pin) => rpc("aux_reenvios_disponibles", { p_usuario: usuario, p_pin: pin }),
  tomarReenvio: (usuario, pin, rutaOrigen, numero, rutaDestino) => rpc("aux_tomar_reenvio", {
    p_usuario: usuario, p_pin: pin, p_ruta_origen: rutaOrigen, p_numero: numero, p_ruta_destino: rutaDestino
  }),
  clientesGps: (usuario, pin) => rpc("aux_clientes_gps", { p_usuario: usuario, p_pin: pin }),
  guardarGpsCliente: (usuario, pin, g) => rpc("aux_guardar_gps_cliente", {
    p_usuario: usuario, p_pin: pin, p_nombre: g.nombre, p_lat: g.lat, p_lng: g.lng, p_direccion: g.direccion || null
  }),
  productos: (usuario, pin) => rpc("aux_productos", { p_usuario: usuario, p_pin: pin }),
  chatContactos: (usuario, pin) => rpc("aux_chat_contactos", { p_usuario: usuario, p_pin: pin }),
  chatMensajes: (usuario, pin, desde) => rpc("aux_chat_mensajes", { p_usuario: usuario, p_pin: pin, p_desde: desde || 0 }),
  chatAdjunto: (usuario, pin, id) => rpc("aux_chat_adjunto", { p_usuario: usuario, p_pin: pin, p_id: id }),
  chatEnviar: (usuario, pin, m) => rpc("aux_chat_enviar", {
    p_usuario: usuario, p_pin: pin, p_para: m.para || null, p_tipo: m.tipo, p_texto: m.texto || null,
    p_adj_nombre: m.adjNombre || null, p_adj_mime: m.adjMime || null, p_adj_tamano: m.adjTamano || null,
    p_adj_duracion: m.adjDuracion || null, p_adjunto: m.adjunto || null, p_miniatura: m.miniatura || null
  }),
  /* p = null apaga el seguimiento; si no, { lat, lng, precision, velocidad } */
  ubicacion: (usuario, pin, placa, planilla, p) => rpc("aux_ubicacion", {
    p_usuario: usuario, p_pin: pin, p_placa: placa || "", p_planilla: planilla || "",
    p_lat: p ? p.lat : null, p_lng: p ? p.lng : null, p_precision: p ? p.precision ?? null : null, p_velocidad: p ? p.velocidad ?? null : null
  })
};

/* ---------------- GUARDADO DE LA RUTA ---------------- */
const nul = (v) => (v === "" || v === undefined ? null : v);

/* cerrar = marca la ruta terminada · completo = envía también firmas y fotos aunque no se cierre */
export function buildRutaSnapshot(state, { cerrar = true, completo = false } = {}) {
  const { route, session } = state;
  return {
    rutaId: route.rutaId || newUuid(),
    savedAt: new Date().toISOString(),
    usuario: session.usuario,
    pin: session.pin,
    cerrar,
    completo,
    route,
    facturas: state.facturas,
    devoluciones: state.devoluciones,
    reenvios: state.reenvios,
    fueraPicking: state.fueraPicking || [],
    calcEfectivo: state.calcEfectivo || {}
  };
}

/* Convierte el snapshot al formato que espera la función aux_guardar_ruta.
   En sincronizaciones de avance no se envían firmas ni fotos (pesan mucho). */
export function snapshotToPayload(snap) {
  const { route, facturas, devoluciones, reenvios } = snap;
  const fuera = snap.fueraPicking || [];
  const liviano = !snap.cerrar && !snap.completo;
  const cuadre = computeCuadre(facturas, devoluciones);
  return {
    ruta_id: snap.rutaId,
    reabrir: !snap.cerrar && !!route.reabrir, // el auxiliar reabrió una ruta que ya estaba terminada
    route: { fecha: nul(route.fecha), planilla: route.planilla || "", placa: route.placa || "", conductor: route.conductor || "" },
    valor_total_planilla: cuadre.valorTotalPlanilla,
    total_a_legalizar: cuadre.totalALegalizar,
    total_efectivo: cuadre.totalEfectivo,
    efectivo_contado: snap.cerrar ? efectivoContado(snap.calcEfectivo) : null, // se guarda al terminar la ruta
    // Retenciones guarda además qué facturas son (número y valor), para ponerlas en la NOTA del cuadre
    cuadre: Object.fromEntries(Object.entries(cuadre.buckets).map(([k, b]) => [k, k === "Retenciones" || k === "Reenvío" || k === "Dev Totales"
      ? { count: b.count, valor: b.valor, facturas: b.facturas.map((x) => ({ numero: x.numero, valor: x.valor })) }
      : { count: b.count, valor: b.valor }])),
    facturas: facturas.map((f) => ({
      numero_factura: f.numero,
      fecha: nul(f.fecha),
      planilla: f.planilla || "",
      sucursal_despacho: f.sucursal || "",
      cliente: f.cliente || "",
      razon_social: f.razonSocial || "",
      cantidad_inv: f.cantidadInv ? Number(f.cantidadInv) : null,
      valor_neto: f.valorNeto ? Number(f.valorNeto) : null,
      productos: f.productos && f.productos.length ? f.productos : null,
      vendedor: f.vendedor || "",
      direccion: f.direccion || "",
      barrio: f.barrio || "",
      ciudad: f.ciudad || "",
      telefono: f.telefono || "",
      valor_factura: facturaValor(f),
      descuentos: f.descuentos || [],
      total_descuentos: facturaTotalDescuentos(f),
      retencion: Number(f.retencion) || 0,
      saldo_favor: Number(f.saldoFavor) || 0,
      valor_devuelto: facturaDevParcialValor(f, devoluciones),
      forma_pago: f.formaPago || "",
      mixto_transferencia: Number(f.mixtoTransferencia) || 0,
      mixto_efectivo: Number(f.mixtoEfectivo) || 0,
      comprobante_pago: liviano ? null : f.transferenciaFoto || null,
      estado_entrega: f.estado,
      causal: f.causal || "",
      valor_pagado: facturaSaldoAPagar(f, devoluciones),
      firma_digital: liviano ? null : f.firma || null,
      observaciones: f.observaciones || "",
      confirmada: !!f.confirmada,
      obsequio: !!f.obsequio,
      obsequio_detalle: f.obsequioDetalle || "",
      lat: f.lat ?? null,
      lng: f.lng ?? null,
      entregada_at: f.entregadaAt || null
    })),
    devoluciones: devoluciones.map((d) => ({
      tipo: d.tipo,
      fecha: nul(d.fecha),
      cliente: d.cliente || "",
      factura: d.factura || "",
      asesor: d.asesor || "",
      causal: d.causal || "",
      codigo_producto: d.codigoProducto || "",
      descripcion: d.descripcion || "",
      cantidad: d.cantidad === "" || d.cantidad == null ? null : Number(d.cantidad),
      valor: Number(d.valor) || 0,
      firma: liviano ? null : d.firma || null
    })),
    reenvios: [...reenvios.map((r) => {
      const z = normReenvio(r);
      return { numero: z.numero, valor: z.valor, fecha: nul(z.fecha),
        detalle: { cliente: z.cliente, vendedor: z.vendedor, forma_pago: z.formaPago, estado: z.estado, observaciones: z.observaciones } };
    }),
    // facturas fuera de picking: misma tabla, con detalle.tipo para distinguirlas (incluye el comprobante)
    ...fuera.map((r) => {
      const z = normFuera(r);
      return { numero: z.numero, valor: z.valor, fecha: nul(z.fecha),
        detalle: { tipo: "fuera_picking", cliente: z.cliente, vendedor: z.vendedor, forma_pago: z.formaPago, estado: z.estado, observaciones: z.observaciones,
          causal: z.causal, valor_devuelto: z.valorDevuelto,
          mixto_transferencia: z.mixtoTransferencia, mixto_efectivo: z.mixtoEfectivo, comprobante: z.comprobante || null } };
    })]
  };
}

/* Lo que subió este mismo equipo (ruta -> actualizado_at), para no confundirlo con el trabajo de otro */
export const subidasAqui = new Map();
let ultimoError = "";
export const errorDeSubida = () => ultimoError;

async function uploadSnapshot(snap) {
  const res = await rpc("aux_guardar_ruta", {
    p_usuario: snap.usuario, p_pin: snap.pin, p_data: snapshotToPayload(snap), p_cerrar: snap.cerrar !== false
  });
  if (res && res.actualizado_at) subidasAqui.set(snap.rutaId, res.actualizado_at);
  return res;
}

/* Cierra la ruta. Devuelve { ok, queued, error, actualizado_at } */
export async function guardarRuta(snap) {
  if (!navigator.onLine) {
    await setPending([...(await getPending()), snap]);
    return { ok: false, queued: true };
  }
  try {
    const res = await uploadSnapshot(snap);
    return { ok: true, queued: false, actualizado_at: res && res.actualizado_at };
  } catch (e) {
    console.error("Supabase:", e);
    ultimoError = e.message || "";
    // si es un error de credenciales no tiene sentido reintentar solo
    await setPending([...(await getPending()), snap]);
    return { ok: false, queued: true, error: e };
  }
}

/* Sincroniza el avance sin cerrar la ruta (el admin lo ve casi en tiempo real). No lanza errores.
   Devuelve la respuesta del servidor (con actualizado_at) o false si no se pudo subir. */
export async function sincronizarAvance(snap) {
  if (!navigator.onLine) return false;
  try { return (await uploadSnapshot(snap)) || true; }
  catch (e) { console.warn("Sincronización de avance:", e); return false; }
}

/* Sube las rutas que quedaron en cola. Devuelve cuántas se subieron. */
let syncing = false;
export async function syncPending() {
  if (syncing || !navigator.onLine) return 0;
  syncing = true;
  try {
    const list = await getPending();
    const rest = [];
    let sent = 0;
    for (const snap of list) {
      try { await uploadSnapshot(snap); sent++; } catch (e) { console.warn("Reintento fallido:", e); ultimoError = e.message || ""; rest.push(snap); }
    }
    await setPending(rest);
    return sent;
  } finally {
    syncing = false;
  }
}
