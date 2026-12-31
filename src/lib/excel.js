/* Carga del reporte de rutas (ej. "RUTA - 2026-10-17.xls").
   Se leen: Fecha planilla, Vehículo, Nombre conductor, Nro documento, Desc. sucursal despacho (= nombre del negocio),
   Razón social cliente despacho (= nombre que va en el formato de devolución), Cantidad inv., Valor neto,
   Nombre vendedor, Nro documento planilla, Direccion1, Barrio, Desc. ciudad y Desc. item (producto).
   El reporte trae una fila por producto: la factura queda con su lista de productos (cantidad y valor de cada uno)
   y la cantidad y el valor neto se suman por factura. El resto de columnas se ignora. Un mismo archivo puede traer varias planillas
   (una por vehículo): se agrupan para que el auxiliar elija la suya. */
import { normHeader, uid, num } from "./utils.js";
import { PLANTILLA_COLUMNAS } from "./constants.js";

const loadXlsx = () => import("xlsx");

const HEADER_CANDIDATES = {
  fecha: ["fecha", "fechadocumento", "fechafactura", "fechadespacho", "fechaplanilla"],
  vehiculo: ["vehiculo", "placa", "placavehiculo", "vehiculoplaca"],
  conductor: ["nombreconductor", "conductor", "nomconductor"],
  documento: ["nrodocumento", "numerodocumento", "nodocumento", "numdocumento", "documento", "numerofactura", "factura", "nrofactura"],
  sucursal: ["descsucursaldespacho", "sucursaldespacho", "descsucursal", "sucursal", "sucursalcliente"],
  razon: ["razonsocialclientedespacho", "razonsocialcliente", "razonsocial"],
  cantidad: ["cantidadinv", "cantidadinventario", "cantidad"],
  valorNeto: ["valorneto", "neto"],
  item: ["descitem", "descripcionitem", "item", "descproducto", "producto"],
  direccion: ["direccion1", "direccion", "direcciondespacho"],
  barrio: ["barrio", "descbarrio"],
  ciudad: ["descciudad", "ciudad", "municipio"],
  vendedor: ["nombrevendedor", "vendedor", "nomvendedor", "asesor", "asesorcomercial"],
  planilla: ["nrodocumentoplanilla", "numerodocumentoplanilla", "documentoplanilla", "numeroplanilla", "nroplanilla", "noplanilla", "planilla", "numplanilla"]
};

/* Título de cada campo en la plantilla, en el orden de PLANTILLA_COLUMNAS (para decirle al admin qué se encontró y qué falta) */
const CAMPOS = ["fecha", "vehiculo", "conductor", "documento", "item", "sucursal", "razon", "direccion", "barrio", "ciudad", "cantidad", "valorNeto", "vendedor", "planilla"];
/* Campos que también se aceptan si el título solo contiene el nombre (ej. "Direccion1 cliente").
   Fecha, documento, cantidad y planilla no: hay varias columnas parecidas y se podría tomar la que no es */
const FLEXIBLES = ["item", "sucursal", "razon", "direccion", "barrio", "ciudad", "valorNeto", "vendedor", "conductor", "vehiculo"];
/* Sin estos no se puede armar ni asignar la ruta */
const OBLIGATORIOS = ["conductor", "planilla", "valorNeto"];

/* Algunos reportes traen títulos arriba: se busca la fila que tenga los encabezados */
function findHeaderRow(matrix) {
  const all = new Set(Object.values(HEADER_CANDIDATES).flat());
  let best = { idx: -1, hits: 0 };
  matrix.slice(0, 25).forEach((row, idx) => {
    const hits = row.filter((c) => all.has(normHeader(c))).length;
    if (hits > best.hits) best = { idx, hits };
  });
  return best.hits >= 2 ? best.idx : -1;
}

function resolveColumns(headerRow) {
  const norm = headerRow.map(normHeader);
  const cols = {};
  Object.entries(HEADER_CANDIDATES).forEach(([field, cands]) => {
    // prioridad al candidato más específico (orden de la lista)
    const found = cands.map((c) => norm.indexOf(c)).find((i) => i >= 0);
    cols[field] = found === undefined ? -1 : found;
  });
  // lo que falte se busca por parecido, solo entre las columnas que nadie ha tomado
  const usadas = new Set(Object.values(cols));
  FLEXIBLES.filter((field) => cols[field] < 0).forEach((field) => {
    const cands = HEADER_CANDIDATES[field].filter((c) => c.length > 4);
    const i = norm.findIndex((h, n) => !usadas.has(n) && !/^(cod|nro|num|id)/.test(h) && cands.some((c) => h.includes(c)));
    if (i >= 0) { cols[field] = i; usadas.add(i); }
  });
  return cols;
}

function formatFecha(v) {
  if (v instanceof Date && !isNaN(v)) {
    // algunos archivos traen la medianoche unos minutos corrida (23:56 del día anterior): se ajusta para no cambiar de día
    v = new Date(v.getTime() + 5 * 60000);
    return v.getFullYear() + "-" + String(v.getMonth() + 1).padStart(2, "0") + "-" + String(v.getDate()).padStart(2, "0");
  }
  const s = String(v || "").trim();
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/); // dd/mm/aaaa
  if (m) return m[3] + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0");
  return s.slice(0, 10);
}

const cleanDoc = (v) => String(v == null ? "" : v).trim().replace(/\.0+$/, "");

const texto = (v) => String(v == null ? "" : v).trim().replace(/\s+/g, " ");

/* Suma la fila a la lista de productos de la factura (el mismo producto repetido queda en una sola línea) */
function sumarProducto(productos, nombre, cantidad, valor) {
  if (!nombre) return;
  const p = productos.find((x) => x.nombre === nombre);
  if (p) { p.cantidad += cantidad; p.valor = Math.round((p.valor + valor) * 100) / 100; }
  else productos.push({ nombre, cantidad, valor: Math.round(valor * 100) / 100 });
}

export async function parsePlanillaExcel(file) {
  const XLSX = await loadXlsx();
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
  // los datos pueden venir en cualquier hoja: se usa la primera que tenga los encabezados
  const hojas = wb.SheetNames.map((n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: "", raw: true })).filter((m) => m.length);
  if (!hojas.length) throw new Error("El archivo está vacío");
  const matrix = hojas.find((m) => findHeaderRow(m) >= 0) || hojas[0];

  const hIdx = findHeaderRow(matrix);
  if (hIdx < 0) throw new Error("No se encontraron los encabezados de la plantilla (" + PLANTILLA_COLUMNAS.join(", ") + ")");
  const cols = resolveColumns(matrix[hIdx]);
  if (cols.documento < 0) throw new Error("Falta la columna NUMERO DOCUMENTO");

  const get = (row, field) => (cols[field] >= 0 ? row[cols[field]] : "");
  const grupos = new Map(); // planilla -> { route, facturas }
  const vistos = new Map(); // numero de factura -> factura ya creada (para sumar sus filas de producto)
  const nume = (v) => {
    if (typeof v === "number") return v;
    const n = Number(String(v == null ? "" : v).replace(/[^0-9.-]/g, ""));
    return isNaN(n) ? 0 : n;
  };

  matrix.slice(hIdx + 1).forEach((row) => {
    const numero = cleanDoc(get(row, "documento"));
    if (!numero) return;
    // un documento viene repetido (una fila por producto): se toma una sola vez y se suman cantidad y valor neto
    if (vistos.has(numero)) {
      const fa = vistos.get(numero);
      fa.cantidadInv += nume(get(row, "cantidad"));
      fa.valorNeto = Math.round((fa.valorNeto + nume(get(row, "valorNeto"))) * 100) / 100;
      fa.valorFactura = Math.round(fa.valorNeto);
      sumarProducto(fa.productos, texto(get(row, "item")), nume(get(row, "cantidad")), nume(get(row, "valorNeto")));
      return;
    }
    const planilla = cleanDoc(get(row, "planilla"));
    const placa = String(get(row, "vehiculo") || "").trim().toUpperCase();
    const key = planilla || placa || "SIN PLANILLA";
    if (!grupos.has(key)) {
      grupos.set(key, {
        key,
        route: { fecha: formatFecha(get(row, "fecha")), placa, conductor: String(get(row, "conductor") || "").trim(), planilla },
        facturas: []
      });
    }
    const sucursal = String(get(row, "sucursal") || "").trim();
    const nueva = {
      id: uid("fac"),
      numero,
      fecha: formatFecha(get(row, "fecha")),
      sucursal,
      planilla,
      cliente: sucursal, // "Desc. sucursal despacho" es el nombre del negocio
      razonSocial: String(get(row, "razon") || "").trim(), // "Razón social cliente despacho": va en el formato de devolución
      cantidadInv: nume(get(row, "cantidad")),
      valorNeto: nume(get(row, "valorNeto")),
      vendedor: String(get(row, "vendedor") || "").trim().toUpperCase(),
      direccion: texto(get(row, "direccion")),
      barrio: texto(get(row, "barrio")),
      ciudad: texto(get(row, "ciudad")),
      productos: [],
      telefono: "",
      valorFactura: Math.round(nume(get(row, "valorNeto"))),
      descuentos: [],
      retencion: 0,
      saldoFavor: 0,
      formaPago: "",
      mixtoTransferencia: 0,
      mixtoEfectivo: 0,
      transferenciaFoto: null,
      clienteDev: "",
      botellasDev: "",
      estado: "OK",
      causal: "",
      firma: null,
      observaciones: "",
      confirmada: false,
      obsequio: false,
      obsequioDetalle: "",
      lat: null,
      lng: null,
      entregadaAt: null,
      refLat: null,
      refLng: null
    };
    sumarProducto(nueva.productos, texto(get(row, "item")), nueva.cantidadInv, nueva.valorNeto);
    vistos.set(numero, nueva);
    grupos.get(key).facturas.push(nueva);
  });

  if (!grupos.size) throw new Error("No se encontró ninguna factura en la columna Nro documento");
  // [{ key, route:{fecha,placa,conductor,planilla}, facturas:[...] }] — una entrada por planilla
  const salida = Array.from(grupos.values());
  // qué columna del archivo se usó para cada dato (el orden en el archivo no importa)
  salida.columnas = CAMPOS.map((campo, i) => ({ nombre: PLANTILLA_COLUMNAS[i], titulo: cols[campo] >= 0 ? texto(matrix[hIdx][cols[campo]]) : "", obligatoria: OBLIGATORIOS.includes(campo) }));
  return salida;
}

export const PLANTILLA_EJEMPLO = [
  PLANTILLA_COLUMNAS,
  [new Date(2026, 9, 16), "BHK744", "LOPEZ SANCHEZ VICTOR HUGO", "FVE-00000001", "AASA 24 TETRA 1050", "TIENDA EJEMPLO UNO", "CLIENTE EJEMPLO UNO", "CR 5 10 20", "CENTRO", "Santa Marta", 4, 206400, "VENDEDOR EJEMPLO", "1PL-00000001"],
  [new Date(2026, 9, 16), "BHK744", "LOPEZ SANCHEZ VICTOR HUGO", "FVE-00000001", "ANTIOQUEÑO SIN AZUCAR 24 750", "TIENDA EJEMPLO UNO", "CLIENTE EJEMPLO UNO", "CR 5 10 20", "CENTRO", "Santa Marta", 2, 85000, "VENDEDOR EJEMPLO", "1PL-00000001"],
  [new Date(2026, 9, 16), "BHK744", "LOPEZ SANCHEZ VICTOR HUGO", "FVE-00000002", "RON MEDELLIN 3 AÑOS X 750", "TIENDA EJEMPLO DOS", "CLIENTE EJEMPLO DOS", "CL 12 8 30", "PESCAITO", "Santa Marta", 2, 95500, "VENDEDOR EJEMPLO", "1PL-00000001"]
];

export async function descargarPlantilla() {
  const XLSX = await loadXlsx();
  const ws = XLSX.utils.aoa_to_sheet(PLANTILLA_EJEMPLO, { cellDates: true });
  ws["!cols"] = PLANTILLA_COLUMNAS.map((c) => ({ wch: Math.max(16, c.length + 4) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Planilla");
  XLSX.writeFile(wb, "plantilla_facturas_ruta.xlsx");
}

/* ---------- Productos (sección 6, se conserva igual) ---------- */
export async function parseProductosExcel(file, startIndex) {
  const XLSX = await loadXlsx();
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });
  const out = [];
  rows.forEach((r) => {
    const nombre = r["PRODUCTO/REFERENCIA"] || r["PRODUCTO"] || r["producto"] || r["Producto"] || "";
    const valor = r["valor unitario"] || r["VALOR UNITARIO"] || r["Valor Unitario"] || r["valorUnitario"] || 0;
    const barras = r["CODIGO DE BARRAS"] || r["codigo_barras"] || r["Codigo Barras"] || "";
    if (!nombre) return;
    out.push({
      codigo: "P" + String(startIndex + out.length + 1).padStart(4, "0"),
      nombre: String(nombre).trim(),
      valorUnitario: num(valor),
      codigoBarras: String(barras || "")
    });
  });
  return out;
}
