import { DENOMINACIONES_EFECTIVO } from "../lib/constants.js";
import { money } from "../lib/utils.js";

/* Dinero contado en la calculadora de billetes que se guardó al terminar la ruta */
export default function EfectivoContado({ ruta, clase = "doc-tbl" }) {
  const c = ruta.efectivo_contado;
  if (!c) return null;
  const total = Number(c.total) || 0;
  const dif = Math.round(total - (Number(ruta.total_efectivo) || 0));
  return (
    <>
      <h4 style={{ margin: "12px 0 4px" }}>💵 Dinero contado</h4>
      <table className={clase}>
        <thead><tr><th>Denominación</th><th>Cantidad</th><th>Subtotal</th></tr></thead>
        <tbody>
          {DENOMINACIONES_EFECTIVO.filter((d) => Number(c.billetes?.[d])).map((d) => (
            <tr key={d}><td>{money(d)}</td><td>{c.billetes[d]}</td><td>{money(d * c.billetes[d])}</td></tr>
          ))}
          <tr className="cuadre-sum"><td><b>Total contado</b></td><td></td><td><b>{money(total)}</b></td></tr>
          <tr className="cuadre-sum"><td>Efectivo de la ruta</td><td></td><td>{money(ruta.total_efectivo)}</td></tr>
          <tr className="cuadre-sum"><td>Diferencia</td><td></td><td>{dif ? (dif > 0 ? "Sobran " : "Faltan ") + money(Math.abs(dif)) : "✔ Cuadra"}</td></tr>
        </tbody>
      </table>
    </>
  );
}
