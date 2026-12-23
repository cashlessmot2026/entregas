/* Lista de comprobantes de transferencia de una ruta para pdfTransferencias: un elemento por foto,
   con los datos de su factura. La usan el Cuadre (ruta en curso) y el Historial (rutas guardadas).
   facturas: con transferenciaFoto y saldo ya calculado · fueraPicking: con comprobante */
import { FORMA_MIXTA } from "./constants.js";
import { facturaValor } from "./calc.js";
import { money, num, fotosPago } from "./utils.js";

const pagos = (fp, valor, transf, efect) => fp === FORMA_MIXTA
  ? "Forma de pago: " + fp + " · Transferencia: " + money(num(transf)) + " · Efectivo: " + money(num(efect))
  : "Forma de pago: " + (fp || "-") + " · Valor transferido: " + money(valor);
const cuenta = (i, n) => (n > 1 ? " — comprobante " + (i + 1) + " de " + n : "");

export function itemsTransferencias(facturas, fueraPicking, fechaRuta) {
  const items = [];
  facturas.forEach((f) => {
    const fotos = fotosPago(f.transferenciaFoto);
    fotos.forEach((src, i) => items.push({
      src,
      titulo: "Factura #" + f.numero + cuenta(i, fotos.length),
      lineas: [
        "Cliente: " + (f.cliente || "-") + (f.razonSocial && f.razonSocial !== f.cliente ? " · Razón social: " + f.razonSocial : ""),
        "Vendedor: " + (f.vendedor || "-") + " · Estado: " + (f.estado || "-") + " · Fecha: " + (f.fecha || fechaRuta || "-"),
        "Valor factura: " + money(facturaValor(f)) + " · Saldo a pagar: " + money(f.saldo),
        pagos(f.formaPago, f.saldo, f.mixtoTransferencia, f.mixtoEfectivo),
        ...(f.observaciones ? ["Observaciones: " + f.observaciones] : [])
      ]
    }));
  });
  (fueraPicking || []).forEach((r) => {
    const fotos = fotosPago(r.comprobante);
    fotos.forEach((src, i) => items.push({
      src,
      titulo: "Factura #" + r.numero + " (fuera de picking)" + cuenta(i, fotos.length),
      lineas: [
        "Cliente: " + (r.cliente || "-"),
        "Vendedor: " + (r.vendedor || "-") + " · Estado: " + (r.estado || "-"),
        "Valor factura: " + money(num(r.valor)) + (num(r.valorDevuelto) ? " · Devuelto: " + money(r.valorDevuelto) : ""),
        pagos(r.formaPago, num(r.valor) - num(r.valorDevuelto), r.mixtoTransferencia, r.mixtoEfectivo),
        ...(r.observaciones ? ["Observaciones: " + r.observaciones] : [])
      ]
    }));
  });
  return items;
}

/* Respuesta de aux_ruta_fotos -> formato de la app */
export const facturaDeFotos = (f) => ({
  numero: f.numero, cliente: f.cliente, razonSocial: f.razon_social, vendedor: f.vendedor, estado: f.estado, fecha: f.fecha,
  valorFactura: f.valor, saldo: Number(f.valor_pagado) || 0, formaPago: f.forma_pago,
  mixtoTransferencia: f.mixto_transferencia, mixtoEfectivo: f.mixto_efectivo,
  observaciones: f.observaciones, transferenciaFoto: f.comprobante
});
