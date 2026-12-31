import { createContext, useContext, useEffect, useMemo, useRef, useState, useCallback } from "react";
import { loadState, saveStateDebounced, saveStateNow, emptyRoute, migrateFactura } from "./lib/storage.js";
import { uid, num, normText, normReenvio, normFuera, esFuera, normProductos } from "./lib/utils.js";
import { DENOMINACIONES_EFECTIVO } from "./lib/constants.js";

const StoreCtx = createContext(null);
const ToastCtx = createContext(() => {});

export const useStore = () => useContext(StoreCtx);
export const useToast = () => useContext(ToastCtx);

const DEV_TOTAL_DESC = "DEVOLUCIÓN TOTAL DE FACTURA";

function findCliente(clientes, nombre) {
  const n = normText(nombre);
  return n ? clientes.find((c) => normText(c.nombre) === n) : null;
}

/* Crea o actualiza el cliente en la base de datos a partir de la factura */
function upsertCliente(clientes, f) {
  const nombre = (f.cliente || "").trim();
  if (!nombre) return clientes;
  const cli = findCliente(clientes, nombre);
  if (cli) {
    const patch = {};
    if (f.direccion && f.direccion !== cli.direccion) patch.direccion = f.direccion;
    if (f.telefono && !cli.telefono) patch.telefono = f.telefono;
    if (f.barrio && !cli.barrio) patch.barrio = f.barrio;
    if (f.vendedor && !cli.vendedor) patch.vendedor = f.vendedor;
    if (!Object.keys(patch).length) return clientes;
    return clientes.map((c) => (c.id === cli.id ? { ...c, ...patch } : c));
  }
  return [...clientes, {
    id: uid("cli"), nombre, negocio: f.sucursal || "", telefono: f.telefono || "",
    direccion: f.direccion || "", barrio: f.barrio || "", horario: "", vendedor: f.vendedor || ""
  }];
}

/* Unidades de una Dev Total: las que indique el auxiliar o, si no, las unidades totales de la factura */
function unidadesDevTotal(f) {
  if (f.botellasDev !== "" && f.botellasDev != null) return num(f.botellasDev);
  return num(f.cantidadInv) || "";
}

/* Mantiene el registro automático de "Dev Total" en el documento de devolución */
function syncDevTotal(devoluciones, f, route) {
  const rest = devoluciones.filter((d) => !(d.facturaId === f.id && d.tipo === "total"));
  if (f.estado !== "Dev Total") return rest;
  const prev = devoluciones.find((d) => d.facturaId === f.id && d.tipo === "total");
  return [...rest, {
    id: prev ? prev.id : uid("dev"),
    tipo: "total",
    facturaId: f.id,
    fecha: f.fecha || route.fecha,
    placa: route.placa,
    cliente: f.razonSocial || f.clienteDev || f.cliente,
    factura: f.numero,
    asesor: f.vendedor,
    causal: f.causal || "",
    codigoProducto: (prev && prev.codigoProducto) || "12", // el auxiliar puede cambiarlo en la pestaña Devolución
    descripcion: DEV_TOTAL_DESC,
    cantidad: unidadesDevTotal(f),
    valor: num(f.valorFactura),
    firma: f.firma || null
  }];
}

/* Productos devueltos de una factura fuera de picking (registros del formato de devolución con tipo "fuera") */
export const esDevDeFuera = (d, numero) => d.tipo === "fuera" && String(d.factura) === String(numero);
const totalDevFuera = (devoluciones, numero) => devoluciones.filter((d) => esDevDeFuera(d, numero)).reduce((t, d) => t + num(d.valor), 0);

function addVendedorTo(list, name) {
  const v = (name || "").trim().toUpperCase();
  return v && !list.includes(v) ? [...list, v] : list;
}

/* Factura tal como la guarda el servidor (con el avance de la ruta) -> formato local */
function facturaDeServidor(rf, r) {
  return migrateFactura({
    id: uid("fac"), numero: rf.numero, fecha: rf.fecha || r.fecha || "", sucursal: rf.sucursal || "",
    planilla: rf.planilla || r.planilla || "", cliente: rf.cliente || rf.sucursal || "", vendedor: (rf.vendedor || "").toUpperCase(),
    direccion: rf.direccion || "", barrio: rf.barrio || "", ciudad: rf.ciudad || "", telefono: rf.telefono || "",
    refLat: rf.ref_lat, refLng: rf.ref_lng,
    razonSocial: rf.razon_social || "", cantidadInv: rf.cantidad_inv, valorNeto: rf.valor_neto, productos: rf.productos,
    // avance guardado en el servidor (si la ruta ya se había trabajado o terminado)
    valorFactura: rf.valor_factura, descuentos: Array.isArray(rf.descuentos) ? rf.descuentos : [], retencion: rf.retencion,
    saldoFavor: rf.saldo_favor, formaPago: rf.forma_pago || "", mixtoTransferencia: rf.mixto_transferencia, mixtoEfectivo: rf.mixto_efectivo,
    estado: rf.estado_entrega || "OK", causal: rf.causal || "", observaciones: rf.observaciones || "", confirmada: !!rf.confirmada,
    obsequio: !!rf.obsequio, obsequioDetalle: rf.obsequio_detalle || "", lat: rf.lat, lng: rf.lng,
    entregadaAt: rf.entregada_at || null, firma: rf.firma_digital || null, comprobanteServidor: !!rf.tiene_comprobante
  });
}

/* El nombre del negocio y las botellas de una Dev Total viajan en su registro de devolución:
   al traer la ruta del servidor se vuelven a poner en la factura. */
function datosDevTotal(facturas, devoluciones) {
  return facturas.map((f) => {
    if (f.estado !== "Dev Total") return f;
    const d = devoluciones.find((x) => x.facturaId === f.id && x.tipo === "total");
    if (!d) return f;
    return { ...f, clienteDev: !f.razonSocial && d.cliente && d.cliente !== f.cliente ? d.cliente : "", botellasDev: d.cantidad === "" || d.cantidad == null ? "" : Number(d.cantidad) };
  });
}

function devolucionesDeServidor(r, facturas) {
  const porNumero = Object.fromEntries(facturas.map((f) => [String(f.numero), f.id]));
  return (r.devoluciones || []).map((d) => ({
    id: uid("dev"), tipo: d.tipo || "parcial", facturaId: d.tipo === "fuera" ? null : porNumero[String(d.factura)] || null, fecha: d.fecha || r.fecha,
    placa: r.placa || "", cliente: d.cliente || "", factura: d.factura || "", asesor: d.asesor || "", causal: d.causal || "",
    codigoProducto: d.codigo_producto || "", descripcion: d.descripcion || "", cantidad: d.cantidad == null ? "" : Number(d.cantidad),
    valor: Number(d.valor) || 0, firma: d.firma || null
  }));
}

/* dinero contado que se guardó al terminar la ruta -> casillas de la calculadora */
const calcDeServidor = (r) => (r.efectivo_contado && r.efectivo_contado.billetes) || {};

const reenviosDeServidor = (r) => (r.reenvios || []).filter((z) => !esFuera(z)).map((z) => ({ id: uid("rz"), ...normReenvio(z), fecha: z.fecha || r.fecha }));
const fueraDeServidor = (r) => (r.reenvios || []).filter(esFuera).map((z) => ({ id: uid("fp"), ...normFuera(z), fecha: z.fecha || r.fecha }));

function createActions(set, get) {
  const patchFactura = (s, id, fn) => {
    let changed = null;
    const facturas = s.facturas.map((f) => (f.id === id ? (changed = fn(f)) : f));
    return { facturas, changed };
  };

  const actions = {
    /* ---------- sesión del auxiliar ---------- */
    login({ nombre, usuario, pin }) {
      const n = nombre.trim().toUpperCase();
      set((s) => {
        // si entra otro auxiliar en el mismo equipo no se mezcla su ruta con la anterior
        const otro = s.route.auxUsuario && s.route.auxUsuario !== usuario;
        const base = otro ? { ...s, route: emptyRoute(n), facturas: [], devoluciones: [], reenvios: [], fueraPicking: [], calcEfectivo: {} } : s;
        return {
          ...base,
          session: { auxiliar: n, usuario, pin, desde: new Date().toISOString() },
          route: { ...base.route, auxiliar: n, auxUsuario: usuario }
        };
      });
    },
    logout() {
      set((s) => ({ ...s, session: { auxiliar: "", usuario: "", pin: "" } }));
    },

    /* ---------- ruta asignada por el administrador ---------- */
    /* elegida = la abrió el auxiliar a mano: no se cambia sola por otra más reciente
       reabrir = la ruta estaba terminada y el auxiliar la abre de nuevo para modificarla */
    loadAsignada(r, { reabrir = false, vistoAt = "", elegida = false } = {}) {
      set((s) => {
        let vendedores = s.vendedores;
        let clientes = s.clientes;
        const facturas = (r.facturas || []).map((rf) => {
          const base = facturaDeServidor(rf, r);
          vendedores = addVendedorTo(vendedores, base.vendedor);
          const cli = findCliente(clientes, base.cliente);
          const full = cli ? { ...base, direccion: base.direccion || cli.direccion || "", barrio: base.barrio || cli.barrio || "", telefono: base.telefono || cli.telefono || "" } : base;
          clientes = upsertCliente(clientes, full);
          return full;
        });
        const devoluciones = devolucionesDeServidor(r, facturas);
        const facturasFull = datosDevTotal(facturas, devoluciones);
        const reenvios = reenviosDeServidor(r);
        return {
          ...s,
          vendedores,
          clientes,
          route: {
            ...emptyRoute(s.session.auxiliar),
            auxUsuario: s.session.usuario,
            conductor: r.conductor || "", placa: r.placa || "", fecha: r.fecha || s.route.fecha,
            planilla: r.planilla || "", rutaId: r.id,
            terminada: r.estado === "cerrada" && !reabrir, terminadaAt: r.estado === "cerrada" && !reabrir ? new Date().toISOString() : "",
            syncedAt: r.actualizado_at || "", dirty: reabrir, reabrir, vistoAt, elegida
          },
          facturas: facturasFull,
          devoluciones,
          reenvios,
          fueraPicking: fueraDeServidor(r),
          calcEfectivo: calcDeServidor(r)
        };
      });
    },
    /* Trae del servidor los cambios hechos desde otro equipo (APK / enlace web) sobre la misma ruta.
       Se conservan los datos que solo existen en este equipo (id, foto del comprobante). */
    aplicarServidor(r) {
      set((s) => {
        const locales = Object.fromEntries(s.facturas.map((f) => [String(f.numero), f]));
        const vistos = new Set();
        const delServidor = (r.facturas || []).map((rf) => {
          const nueva = facturaDeServidor(rf, r);
          vistos.add(String(rf.numero));
          const loc = locales[String(rf.numero)];
          if (!loc) return nueva;
          return { ...loc, ...nueva, id: loc.id, firma: nueva.firma || loc.firma, transferenciaFoto: loc.transferenciaFoto };
        });
        const soloLocales = s.facturas.filter((f) => !vistos.has(String(f.numero)));
        const facturas0 = [...delServidor, ...soloLocales];
        const devoluciones = devolucionesDeServidor(r, facturas0);
        const facturas = datosDevTotal(facturas0, devoluciones);
        return {
          ...s,
          facturas,
          devoluciones,
          reenvios: reenviosDeServidor(r),
          fueraPicking: fueraDeServidor(r),
          calcEfectivo: r.efectivo_contado ? calcDeServidor(r) : s.calcEfectivo,
          route: { ...s.route, syncedAt: r.actualizado_at || s.route.syncedAt || "", dirty: false, terminada: r.estado === "cerrada" && !s.route.reabrir }
        };
      });
    },
    /* Este equipo tiene cambios sin subir y otro equipo también guardó la misma ruta: antes de subir lo de aquí se
       recupera lo que el otro ya confirmó (y aquí sigue pendiente) para no borrarlo. */
    fusionarServidor(r) {
      set((s) => {
        const locales = new Map(s.facturas.map((f) => [String(f.numero), f]));
        const tomar = (r.facturas || []).filter((rf) => { const l = locales.get(String(rf.numero)); return !l || (rf.confirmada && !l.confirmada); });
        const nums = new Set(tomar.map((rf) => String(rf.numero)));
        const nuevas = new Map(tomar.map((rf) => {
          const l = locales.get(String(rf.numero)), n = facturaDeServidor(rf, r);
          return [String(rf.numero), l ? { ...l, ...n, id: l.id, firma: n.firma || l.firma, transferenciaFoto: l.transferenciaFoto } : n];
        }));
        const facturas0 = [...s.facturas.map((f) => nuevas.get(String(f.numero)) || f), ...[...nuevas].filter(([n]) => !locales.has(n)).map(([, f]) => f)];
        const faltan = (deServidor, deAqui) => deServidor.filter((z) => !deAqui.some((x) => String(x.numero) === String(z.numero)));
        const fueraNueva = faltan(fueraDeServidor(r), s.fueraPicking || []);
        const numsFuera = new Set(fueraNueva.map((z) => String(z.numero)));
        const devoluciones = [
          ...s.devoluciones.filter((d) => d.tipo === "fuera" || !nums.has(String(d.factura))),
          ...devolucionesDeServidor(r, facturas0).filter((d) => (d.tipo === "fuera" ? numsFuera : nums).has(String(d.factura)))
        ];
        return {
          ...s, devoluciones, facturas: datosDevTotal(facturas0, devoluciones),
          reenvios: [...s.reenvios, ...faltan(reenviosDeServidor(r), s.reenvios)],
          fueraPicking: [...(s.fueraPicking || []), ...fueraNueva],
          calcEfectivo: Object.keys(s.calcEfectivo || {}).length ? s.calcEfectivo : calcDeServidor(r),
          route: { ...s.route, syncedAt: r.actualizado_at || "", terminada: s.route.terminada || (r.estado === "cerrada" && !s.route.reabrir) }
        };
      });
    },
    /* marca si hay cambios locales sin subir y la última versión conocida del servidor */
    setSync(patch) {
      set((s) => {
        const igual = Object.keys(patch).every((k) => (s.route[k] || "") === (patch[k] || "") || s.route[k] === patch[k]);
        return igual ? s : { ...s, route: { ...s.route, ...patch } };
      });
    },
    /* el auxiliar terminó la ruta: queda guardada, pero se puede seguir editando */
    marcarTerminada(rutaId) {
      set((s) => ({ ...s, route: { ...s.route, rutaId: s.route.rutaId || rutaId, terminada: true, terminadaAt: new Date().toISOString(), reabrir: false } }));
    },
    /* vuelve a poner en curso una ruta terminada. route.reabrir queda en true hasta que el servidor lo confirme */
    reabrirRuta() {
      set((s) => ({ ...s, route: { ...s.route, terminada: false, terminadaAt: "", reabrir: true, dirty: true } }));
    },
    /* agrega las facturas nuevas de la misma ruta: las que el admin subió después o las tomadas de reenvío */
    mergeAsignada(r) {
      const existentes = new Set(get().facturas.map((f) => String(f.numero)));
      const nuevas = (r.facturas || []).filter((rf) => !existentes.has(String(rf.numero)));
      // facturas que el celular ya tenía y a las que el admin les cargó después la razón social, cantidad y valor neto
      const porNumero = new Map((r.facturas || []).map((rf) => [String(rf.numero), rf]));
      const faltan = get().facturas.some((f) => !f.razonSocial && porNumero.get(String(f.numero))?.razon_social);
      if (faltan) {
        set((s) => ({
          ...s,
          devoluciones: s.devoluciones.map((d) => {
            const rf = d.tipo !== "manual" && d.tipo !== "fuera" && porNumero.get(String(d.factura));
            if (!rf || !rf.razon_social) return d;
            const sinUnidades = d.tipo === "total" && (d.cantidad === "" || d.cantidad == null);
            return { ...d, cliente: rf.razon_social, ...(sinUnidades ? { cantidad: num(rf.cantidad_inv) || "" } : {}) };
          }),
          facturas: s.facturas.map((f) => {
            const rf = porNumero.get(String(f.numero));
            if (f.razonSocial || !rf || !rf.razon_social) return f;
            const sinUnidades = f.estado === "Dev Total" && (f.botellasDev === "" || f.botellasDev == null);
            return { ...f, razonSocial: rf.razon_social, cantidadInv: num(rf.cantidad_inv), valorNeto: num(rf.valor_neto),
              valorFactura: num(f.valorFactura) ? f.valorFactura : num(rf.valor_factura),
              ...(sinUnidades ? { botellasDev: num(rf.cantidad_inv) || "" } : {}) };
          })
        }));
      }
      actions.completarProductos(r);
      if (!nuevas.length) return 0;
      set((s) => ({
        ...s,
        facturas: [...s.facturas, ...nuevas.map((rf) => facturaDeServidor(rf, r))]
      }));
      return nuevas.length;
    },
    /* Facturas que este equipo ya tenía y a las que el admin les cargó después los productos, la dirección, el barrio
       y la ciudad. También en rutas terminadas. Devuelve cuántas se completaron. */
    completarProductos(r) {
      const porNumero = new Map((r.facturas || []).map((rf) => [String(rf.numero), rf]));
      const sinProductos = (f) => !f.productos.length && normProductos(porNumero.get(String(f.numero))?.productos).length > 0;
      const n = get().facturas.filter(sinProductos).length;
      if (n) {
        set((s) => ({
          ...s,
          facturas: s.facturas.map((f) => {
            if (!sinProductos(f)) return f;
            const rf = porNumero.get(String(f.numero));
            return { ...f, productos: normProductos(rf.productos), cantidadInv: num(rf.cantidad_inv) || f.cantidadInv, valorNeto: num(rf.valor_neto) || f.valorNeto,
              valorFactura: num(f.valorFactura) ? f.valorFactura : num(rf.valor_factura),
              direccion: f.direccion || rf.direccion || "", barrio: f.barrio || rf.barrio || "", ciudad: f.ciudad || rf.ciudad || "" };
          })
        }));
      }
      return n;
    },
    /* Facturas que el administrador quitó de esta ruta. Si aquí ya se entregó una (sin internet), se conserva:
       el servidor también acepta esa entrega. */
    quitarFacturas(numeros) {
      const nums = new Set((numeros || []).map(String));
      const fuera = (f) => nums.has(String(f.numero)) && (!f.confirmada || f.estado === "Reenvío");
      const n = get().facturas.filter(fuera).length;
      if (n) {
        set((s) => {
          const ids = new Set(s.facturas.filter(fuera).map((f) => f.id));
          return { ...s, facturas: s.facturas.filter((f) => !ids.has(f.id)), devoluciones: s.devoluciones.filter((d) => !ids.has(d.facturaId)) };
        });
      }
      return n;
    },
    setRutaId(id) {
      set((s) => (s.route.rutaId ? s : { ...s, route: { ...s.route, rutaId: id } }));
    },

    /* ---------- ruta ---------- */
    updateRoute(field, value) {
      set((s) => ({ ...s, route: { ...s.route, [field]: value } }));
    },
    importPlanilla({ route, facturas }) {
      const s = get();
      const existentes = new Set(s.facturas.map((f) => String(f.numero)));
      const nuevas = facturas.filter((f) => !existentes.has(String(f.numero)));
      const repetidas = facturas.length - nuevas.length;
      set((st) => {
        const r = { ...st.route };
        // los datos de la ruta vienen de la planilla; solo se pisan los que estén vacíos
        if (route) {
          ["fecha", "placa", "conductor", "planilla"].forEach((k) => {
            if (route[k] && (!r[k] || !st.facturas.length)) r[k] = route[k];
          });
        }
        let vendedores = st.vendedores;
        let clientes = st.clientes;
        const completas = nuevas.map((f) => {
          vendedores = addVendedorTo(vendedores, f.vendedor);
          // si el cliente ya está registrado se traen su dirección y teléfono
          const cli = findCliente(clientes, f.cliente);
          const full = cli ? { ...f, direccion: f.direccion || cli.direccion || "", barrio: f.barrio || cli.barrio || "", telefono: cli.telefono || "" } : f;
          clientes = upsertCliente(clientes, full);
          return full;
        });
        return { ...st, route: r, vendedores, clientes, facturas: [...st.facturas, ...completas] };
      });
      return { nuevas: nuevas.length, repetidas };
    },
    resetRoute() {
      set((s) => ({
        ...s,
        route: { ...emptyRoute(s.session.auxiliar), auxUsuario: s.session.usuario },
        facturas: [],
        devoluciones: [],
        reenvios: [],
        fueraPicking: [],
        calcEfectivo: {}
      }));
    },

    /* ---------- facturas ---------- */
    updateFactura(id, patch) {
      set((s) => {
        const { facturas, changed } = patchFactura(s, id, (f) => {
          const next = { ...f, ...patch };
          // al pasar a Dev Total el auxiliar elige la causal; al salir de Dev Total se limpian los datos propios de ella
          // al pasar a Dev Total se devuelven todas las unidades de la factura (columna "Cantidad" del formato de devolución)
          if (patch.estado === "Dev Total" && f.estado !== "Dev Total") { next.causal = ""; next.botellasDev = num(f.cantidadInv) || ""; }
          if (patch.estado && patch.estado !== "Dev Total" && f.estado === "Dev Total") { next.causal = ""; next.clienteDev = ""; next.botellasDev = ""; }
          if (patch.estado === "OK" || patch.estado === "Reenvío") next.causal = "";
          // al elegir un cliente ya registrado se completan sus datos
          if (patch.cliente !== undefined) {
            const cli = findCliente(s.clientes, patch.cliente);
            if (cli) {
              if (!next.direccion) next.direccion = cli.direccion || "";
              if (!next.barrio) next.barrio = cli.barrio || "";
              if (!next.telefono) next.telefono = cli.telefono || "";
            }
          }
          return next;
        });
        if (!changed) return s;
        let devoluciones = syncDevTotal(s.devoluciones, changed, s.route);
        if (patch.firma !== undefined || patch.cliente !== undefined || patch.vendedor !== undefined) {
          devoluciones = devoluciones.map((d) => (d.facturaId === id
            ? { ...d, firma: changed.firma || d.firma, cliente: changed.razonSocial || (d.tipo === "total" ? changed.clienteDev || changed.cliente : changed.cliente), asesor: changed.vendedor }
            : d));
        }
        const clientes = ["cliente", "direccion", "telefono", "barrio"].some((k) => k in patch) ? upsertCliente(s.clientes, changed) : s.clientes;
        const vendedores = patch.vendedor ? addVendedorTo(s.vendedores, patch.vendedor) : s.vendedores;
        return { ...s, facturas, devoluciones, clientes, vendedores };
      });
    },
    /* GPS tomado en segundo plano después de confirmar la entrega (no pisa una ubicación ya puesta) */
    fijarGpsEntrega(id, { lat, lng }) {
      set((s) => (s.facturas.some((f) => f.id === id && f.confirmada && f.lat == null)
        ? { ...s, facturas: s.facturas.map((f) => (f.id === id ? { ...f, lat, lng } : f)) }
        : s));
    },
    addDescuento(facId) {
      set((s) => ({
        ...s,
        facturas: s.facturas.map((f) => (f.id === facId
          ? { ...f, descuentos: [...(f.descuentos || []), { id: uid("dsc"), concepto: "Descuento comercial", porcentaje: "", valor: 0 }] }
          : f))
      }));
    },
    updateDescuento(facId, dscId, patch) {
      set((s) => ({
        ...s,
        facturas: s.facturas.map((f) => (f.id === facId
          ? { ...f, descuentos: f.descuentos.map((d) => (d.id === dscId ? { ...d, ...patch } : d)) }
          : f))
      }));
    },
    removeDescuento(facId, dscId) {
      set((s) => ({
        ...s,
        facturas: s.facturas.map((f) => (f.id === facId ? { ...f, descuentos: f.descuentos.filter((d) => d.id !== dscId) } : f))
      }));
    },
    deleteFactura(id) {
      set((s) => ({ ...s, facturas: s.facturas.filter((f) => f.id !== id), devoluciones: s.devoluciones.filter((d) => d.facturaId !== id) }));
    },

    /* ---------- devoluciones ---------- */
    addDevolucion(entry) {
      set((s) => ({ ...s, devoluciones: [...s.devoluciones, { id: uid("dev"), tipo: "parcial", facturaId: null, firma: null, ...entry }] }));
    },
    updateDevolucion(id, patch) {
      set((s) => ({ ...s, devoluciones: s.devoluciones.map((d) => (d.id === id ? { ...d, ...patch } : d)) }));
    },
    deleteDevolucion(id) {
      set((s) => {
        const d = s.devoluciones.find((x) => x.id === id);
        let facturas = s.facturas;
        // borrar el registro automático de Dev Total devuelve la factura a "OK"
        if (d && d.tipo === "total" && d.facturaId) {
          facturas = facturas.map((f) => (f.id === d.facturaId ? { ...f, estado: "OK", causal: "" } : f));
        }
        const devoluciones = s.devoluciones.filter((x) => x.id !== id);
        // producto de una factura fuera de picking: se recalcula su valor devuelto
        const fueraPicking = d && d.tipo === "fuera"
          ? (s.fueraPicking || []).map((r) => (String(r.numero) === String(d.factura) ? { ...r, valorDevuelto: totalDevFuera(devoluciones, r.numero) } : r))
          : s.fueraPicking;
        return { ...s, facturas, devoluciones, fueraPicking };
      });
    },

    /* ---------- reenvíos ---------- */
    addReenvio(datos) {
      set((s) => ({ ...s, reenvios: [...s.reenvios, { id: uid("rz"), ...datos, fecha: s.route.fecha }] }));
    },
    deleteReenvio(id) {
      set((s) => ({ ...s, reenvios: s.reenvios.filter((r) => r.id !== id) }));
    },

    /* ---------- facturas fuera de picking (registro: no suman al cuadre) ---------- */
    /* productos = lo devuelto en una Dev Parcial: [{ codigo, nombre, cantidad, valor }]; va al formato de devolución (tipo "fuera") */
    addFuera(datos, productos = []) {
      set((s) => ({
        ...s,
        fueraPicking: [...(s.fueraPicking || []), { id: uid("fp"), ...datos, fecha: s.route.fecha }],
        devoluciones: [...s.devoluciones, ...productos.map((p) => ({
          id: uid("dev"), tipo: "fuera", facturaId: null, firma: null, fecha: s.route.fecha, placa: s.route.placa,
          cliente: datos.cliente, factura: datos.numero, asesor: datos.vendedor, causal: datos.causal,
          codigoProducto: p.codigo || "", descripcion: p.nombre, cantidad: p.cantidad, valor: p.valor
        }))]
      }));
    },
    deleteFuera(id) {
      set((s) => {
        const r = (s.fueraPicking || []).find((x) => x.id === id);
        return {
          ...s,
          fueraPicking: (s.fueraPicking || []).filter((x) => x.id !== id),
          devoluciones: r && r.estado === "Dev Parcial" ? s.devoluciones.filter((d) => !esDevDeFuera(d, r.numero)) : s.devoluciones
        };
      });
    },

    /* ---------- clientes ---------- */
    addCliente(c) {
      set((s) => ({ ...s, clientes: [...s.clientes, { id: uid("cli"), ...c }] }));
    },
    updateCliente(id, patch) {
      set((s) => ({ ...s, clientes: s.clientes.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
    },
    deleteCliente(id) {
      set((s) => ({ ...s, clientes: s.clientes.filter((c) => c.id !== id) }));
    },

    /* ---------- vendedores ---------- */
    addVendedor(nombre) {
      set((s) => ({ ...s, vendedores: addVendedorTo(s.vendedores, nombre) }));
    },

    /* ---------- productos ---------- */
    addProductos(list) {
      set((s) => ({ ...s, productos: [...s.productos, ...list] }));
    },
    updateProducto(codigo, patch) {
      set((s) => ({ ...s, productos: s.productos.map((p) => (p.codigo === codigo ? { ...p, ...patch } : p)) }));
    },
    deleteProducto(codigo) {
      set((s) => ({ ...s, productos: s.productos.filter((p) => p.codigo !== codigo) }));
    },
    /* catálogo que administra el admin (viene del servidor): reemplaza la lista del equipo si cambió */
    setProductos(list) {
      set((s) => (JSON.stringify(s.productos) === JSON.stringify(list) ? s : { ...s, productos: list }));
    },

    /* ---------- calculadora ---------- */
    setCalc(den, value) {
      set((s) => ({ ...s, calcEfectivo: { ...s.calcEfectivo, [den]: num(value) } }));
    },
    clearCalc() {
      // queda en ceros (no vacía) para que en una ruta terminada también se borre lo guardado
      set((s) => ({ ...s, calcEfectivo: Object.fromEntries(DENOMINACIONES_EFECTIVO.map((d) => [d, 0])) }));
    }
  };
  return actions;
}

export function StoreProvider({ children }) {
  const [state, setState] = useState(null);
  const ref = useRef(null);
  ref.current = state;

  useEffect(() => { loadState().then(setState); }, []);
  useEffect(() => { if (state) saveStateDebounced(state); }, [state]);
  useEffect(() => {
    // al minimizar la app o cerrar la pestaña se guarda de inmediato
    const flush = () => { if (document.visibilityState === "hidden" && ref.current) saveStateNow(ref.current); };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", flush);
    return () => { document.removeEventListener("visibilitychange", flush); window.removeEventListener("pagehide", flush); };
  }, []);

  const actions = useMemo(() => createActions(setState, () => ref.current), []);
  const value = useMemo(() => ({ state, actions }), [state, actions]);

  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>;
}

/* ---------- Toasts ---------- */
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const toast = useCallback((msg, kind = "info") => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3400);
  }, []);
  return (
    <ToastCtx.Provider value={toast}>
      {children}
      <div id="toastWrap">
        {toasts.map((t) => <div key={t.id} className={"toast show " + t.kind}>{t.msg}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}
