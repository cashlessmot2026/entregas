import { useMemo, useRef, useState } from "react";
import { normText, money } from "../lib/utils.js";

/* Casilla con lista de sugerencias propia (reemplaza <datalist>).
   En el WebView de algunos Android el <datalist> no deja la opción elegida: el teclado
   (texto predictivo / autocorrección) vuelve a escribir lo que tenía justo después de tocarla.
   Aquí la lista la dibuja la app, al elegir se cierra el teclado y durante un instante se
   ignora lo que el teclado reescriba.

   options: [{ key, label, hint?, search? , ...extra }]
   onChange(texto) en cada tecla · onPick(opcion) al tocar una sugerencia
   onCommit(texto) al salir de la casilla o con Enter (como CommitInput); al elegir una
   sugerencia también se llama con el texto elegido. */
export default function Autocomplete({ value, onChange, onPick, onCommit, options, placeholder, className = "inp", max = 40, ...props }) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef(null);
  const pickRef = useRef(null);
  const closeTimer = useRef(null);

  const idx = useMemo(() => options.map((o) => [o, normText(o.label + " " + (o.search || "")).replace(/\s+/g, " ")]), [options]);
  const texto = value ?? "";
  const words = normText(texto).split(/\s+/).filter(Boolean);
  let total = 0;
  const items = [];
  for (const [o, n] of idx) {
    if (words.every((w) => n.includes(w))) {
      total++;
      if (items.length < max) items.push(o);
    }
  }
  // si lo escrito ya es exactamente una opción, no hace falta mostrar la lista
  const exacta = items.length === 1 && normText(items[0].label) === normText(texto);
  const mostrar = open && items.length > 0 && !exacta;

  const recienElegido = () => pickRef.current && Date.now() - pickRef.current.t < 900;

  const change = (e) => {
    const v = e.target.value;
    // el teclado reescribe su palabra a medio escribir después de elegir: se ignora
    if (recienElegido() && v !== pickRef.current.v) return;
    onChange?.(v);
    setOpen(true);
  };

  const pick = (o) => {
    clearTimeout(closeTimer.current);
    pickRef.current = { v: o.label, t: Date.now() };
    setOpen(false);
    onChange?.(o.label);
    onPick?.(o);
    onCommit?.(o.label);
    inputRef.current?.blur(); // cierra el teclado (termina su palabra en edición)
  };

  const blur = () => {
    closeTimer.current = setTimeout(() => setOpen(false), 250);
    if (!recienElegido()) onCommit?.(texto);
  };

  return (
    <div className="ac-wrap">
      <input
        {...props}
        ref={inputRef}
        className={className}
        value={texto}
        placeholder={placeholder}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        onChange={change}
        onFocus={() => { clearTimeout(closeTimer.current); setOpen(true); }}
        onBlur={blur}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); if (mostrar && items.length === 1) pick(items[0]); else e.currentTarget.blur(); }
          else if (e.key === "Escape") setOpen(false);
        }}
      />
      {mostrar && (
        <div className="ac-list" role="listbox" onMouseDown={(e) => e.preventDefault()}>
          {items.map((o) => (
            <button type="button" key={o.key} role="option" className="ac-item" onClick={() => pick(o)}>
              <span className="ac-label">{o.label}</span>
              {o.hint && <small>{o.hint}</small>}
            </button>
          ))}
          {total > items.length && <div className="ac-more">{total - items.length} más… sigue escribiendo para filtrar</div>}
        </div>
      )}
    </div>
  );
}

/* opciones listas para usar */
export function opcionesProductos(productos) {
  return productos.map((p, i) => ({
    key: (p.codigo || "") + "|" + i,
    label: p.nombre,
    hint: [p.codigo, money(p.valorUnitario)].filter(Boolean).join(" · "),
    search: [p.codigo, p.codigoBarras].filter(Boolean).join(" "),
    producto: p
  }));
}

export function opcionesClientes(clientes) {
  return clientes.map((c, i) => ({ key: (c.id || "") + "|" + i, label: c.nombre }));
}

/* busca un producto por nombre (sin tildes ni espacios de más), código o código de barras */
export function buscarProducto(productos, texto) {
  const raw = String(texto || "").trim();
  if (!raw) return null;
  const t = normText(raw).replace(/\s+/g, " ");
  return productos.find((p) => normText(p.nombre).replace(/\s+/g, " ") === t || (p.codigoBarras && p.codigoBarras === raw) || (p.codigo && normText(p.codigo) === t)) || null;
}
