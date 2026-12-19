-- =====================================================================
--  Códigos de productos según el inventario (Inventario_12-09-2026.xlsx)
--  Ejecutar UNA vez en Supabase -> SQL Editor (se puede repetir sin daño).
--
--  Qué hace:
--   1. Compara por nombre los productos del catálogo con los del Excel
--      (el Excel escribe distinto: "ANTIOQUEÑO TRADICIONAL X 2000" = "ANTIOQUEÑO TRADICIONAL 2000 ML").
--   2. Si el mismo producto quedó dos veces (p. ej. por haber importado el Excel), deja uno solo:
--      conserva el nombre y el valor del catálogo (si el que queda no tenía valor o código de barras,
--      toma el del duplicado) y borra el otro.
--   3. Le pone a cada producto el código del Excel (columna "codigo").
--   4. Cambia el código también en las devoluciones ya registradas.
--   5. Los productos del Excel que no estaban en el catálogo (combos, estuches) se crean con valor 0.
--  Los productos del catálogo que no aparecen en el Excel quedan igual, con su código P00xx.
-- =====================================================================
begin;

create temp table _inv (codigo text primary key, nombre_excel text not null, nombre_catalogo text, codigo_catalogo text) on commit drop;
insert into _inv (codigo, nombre_excel, nombre_catalogo, codigo_catalogo) values
  ('101', 'ANTIOQUEÑO TRADICIONAL X 2000', 'ANTIOQUEÑO TRADICIONAL 2000 ML', 'P0001'),
  ('102', 'ANTIOQUEÑO TRADICIONAL TETRA X 1050', 'ANTIOQUEÑO TRADICIONAL TETRA 1050 ML', 'P0002'),
  ('103', 'ANTIOQUEÑO TRADICIONAL X 1000', 'ANTIOQUEÑO TRADICIONAL 1000 ML', 'P0003'),
  ('104', 'ANTIOQUEÑO TRADICIONAL X 750', 'ANTIOQUEÑO TRADICIONAL 750 ML', 'P0004'),
  ('105', 'ANTIOQUEÑO TRADICIONAL X 375', 'ANTIOQUEÑO TRADICIONAL 375 ML', 'P0005'),
  ('109', 'AGTE ANTIOQUEÑO HERENCIA 750 ML', 'ANTIOQUEÑO TRADICIONAL HERENCIA 750ML', 'P0008'),
  ('201', 'ANTIOQUEÑO SIN AZUCAR X 2000', 'ANTIOQUEÑO SIN AZUCAR 2000 ML', 'P0009'),
  ('202', 'ANTIOQUEÑO SIN AZUCAR TETRA X 1050', 'ANTIOQUEÑO SIN AZUCAR TETRA 1050 ML', 'P0010'),
  ('203', 'ANTIOQUEÑO SIN AZUCAR LIT VIDRIO X 1000', 'ANTIOQUEÑO SIN AZUCAR LIT VIDRIO 1000 ML', 'P0011'),
  ('204', 'ANTIOQUEÑO SIN AZUCAR X 750', 'ANTIOQUEÑO SIN AZUCAR 750 ML', 'P0012'),
  ('205', 'ANTIOQUEÑO SIN AZUCAR X 375', 'ANTIOQUEÑO SIN AZUCAR 375 ML', 'P0013'),
  ('206', 'ANTIOQUEÑO SIN AZUCAR PET X 375', 'ANTIOQUEÑO SIN AZUCAR PET 375 ML', 'P0014'),
  ('209', 'ANTIOQUEÑO SIN AZUCAR TETRA X 260', 'ANTIOQUEÑO SIN AZUCAR TETRA 260 ML', 'P0015'),
  ('211', 'AGUARDIENTE REAL SILVER 1493 X 750', 'ANTIOQUEÑO REAL SILVER 750 ML', 'P0025'),
  ('215', 'AGTE SIN AZ 29° HERENCIA 750 ML', 'ANTIOQUEÑO SIN AZUCAR HERENCIA 750ML', 'P0016'),
  ('301', 'RON MEDELLIN 3 AÑOS X 2000', 'RON MEDELLIN 3 AÑOS 2000 ML', 'P0029'),
  ('302', 'RON MEDELLIN 3 AÑOS TETRA X 1050 ML', 'RON MEDELLIN 3 AÑOS TETRA 1050 ML', 'P0030'),
  ('303', 'RON MEDELLIN 3 AÑO LITRO VIDRIO X 1000', 'RON MEDELLIN 3 AÑO LITRO VIDRIO 1000 ML', 'P0031'),
  ('304', 'RON MEDELLIN 3 AÑOS X 750', 'RON MEDELLIN 3 AÑOS 750 ML', 'P0032'),
  ('305', 'RON MEDELLIN 3 AÑOS X 375', 'RON MEDELLIN 3 AÑOS 375 ML', 'P0033'),
  ('306', 'RON MEDELLIN 3 AÑOS PET X 375', 'RON MEDELLIN 3 AÑOS PET 375 ML', 'P0034'),
  ('307', 'RON MEDELLIN 3 AÑOS TETRABRICK X 260', 'RON MEDELLIN 3 AÑOS TETRA 260 ML', 'P0035'),
  ('309', 'RON MEDELLIN SIN AZUCAR 5A X 750', 'RON MEDELLIN SIN AZUCAR 5A 750 ML', 'P0036'),
  ('310', 'RON MEDELLIN SIN AZUCAR 5A X 375', 'RON MEDELLIN SIN AZUCAR 5A 375 ML', 'P0037'),
  ('311', 'RON 8 AÑOS X 750', 'RON 8 AÑOS 750 ML', 'P0038'),
  ('312', 'RON 8 AÑOS X 375', 'RON 8 AÑOS 375 ML', 'P0039'),
  ('313', 'RON 12 AÑOS X 750', 'RON 12 AÑOS 750 ML', 'P0040'),
  ('314', 'RON MEDELLIN DORADO X 750', 'RON DORADO 750 ML', 'P0043'),
  ('315', 'RON MEDELLIN DORADO X 375', 'RON DORADO 375 ML', 'P0044'),
  ('317', 'RON MEDELLIN GRAN SOLERA 750 ML', 'RON MEDELLIN GRAN SOLERA 19 AÑOS 750 ML', 'P0042'),
  ('1002', 'COMBO 2 MARZO-MAYO 2026', null, null),
  ('1009', 'COMBO 9 MARZO-MAYO 2026', null, null),
  ('1013', 'COMBO 13', null, null),
  ('1014', 'COMBO 14', null, null),
  ('1015', 'COMBO 15', null, null),
  ('1016', 'COMBO 16', null, null),
  ('1017', 'COMBO 17', null, null),
  ('1018', 'COMBO 18', null, null),
  ('1021', 'C21 PAGUE 3 LLEVE 4 ASA 24 260 ML', null, null),
  ('1022', 'C22 PAGUE 3 LLEVE 4 AASA 260 ML', null, null),
  ('1023', 'C23 PAGUE 3 LLEVE 4 RM3A 260 ML', null, null),
  ('1024', 'C24 21 ASA24 1050+3 REAL24 1050 GR 6 ASA', null, null),
  ('1025', 'C25 6 ASA24 1750 + 2 LRM 750 GR 3 ASA24', null, null),
  ('1207', 'AASA 2000 ML GRATIS 2 AASA 260 ML', null, null),
  ('1515', 'ESTUCHE 2X1 REAL 24° SIN AZUCAR 750 ML', null, null),
  ('1518', 'ESTUCHE 2X1 REAL 24° TETRA 1050 ML', null, null);

-- fila que se conserva por cada producto del Excel: la del catálogo (por nombre o código anterior), si no la del nombre del Excel, si no la que ya tenga el código
create temp table _keep on commit drop as
select i.*, coalesce(
  (select p.codigo from public.productos p where i.nombre_catalogo is not null and p.nombre_norm = public.norm_txt(i.nombre_catalogo) order by p.codigo limit 1),
  (select p.codigo from public.productos p where i.codigo_catalogo is not null and p.codigo = i.codigo_catalogo limit 1),
  (select p.codigo from public.productos p where p.nombre_norm = public.norm_txt(i.nombre_excel) order by p.codigo limit 1),
  (select p.codigo from public.productos p where p.codigo = i.codigo limit 1)
) as codigo_actual
from _inv i;

-- duplicados: el mismo producto con otra fila (nombre del catálogo, nombre del Excel o el código nuevo)
create temp table _dup on commit drop as
select distinct k.codigo, p.codigo as codigo_dup
from _keep k
join public.productos p on p.codigo <> k.codigo_actual
 and (p.nombre_norm = public.norm_txt(k.nombre_excel)
      or (k.nombre_catalogo is not null and p.nombre_norm = public.norm_txt(k.nombre_catalogo))
      or p.codigo = k.codigo)
where k.codigo_actual is not null;

-- el que se conserva toma valor y código de barras del duplicado si no los tenía
update public.productos p set
  valor_unitario = case when coalesce(p.valor_unitario, 0) = 0
                        then coalesce((select max(d2.valor_unitario) from _dup d join public.productos d2 on d2.codigo = d.codigo_dup where d.codigo = k.codigo), 0)
                        else p.valor_unitario end,
  codigo_barras  = case when coalesce(p.codigo_barras, '') = ''
                        then coalesce((select max(nullif(d2.codigo_barras, '')) from _dup d join public.productos d2 on d2.codigo = d.codigo_dup where d.codigo = k.codigo), '')
                        else p.codigo_barras end
from _keep k
where p.codigo = k.codigo_actual and exists (select 1 from _dup d where d.codigo = k.codigo);

-- devoluciones ya registradas: código anterior (o del duplicado) -> código del Excel
update public.devoluciones dv set codigo_producto = x.codigo
from (select codigo, codigo_actual as viejo from _keep where codigo_actual is not null
      union select codigo, codigo_dup from _dup) x
where dv.codigo_producto = x.viejo and x.viejo <> x.codigo and coalesce(dv.tipo, '') <> 'total';

-- se borran los duplicados
delete from public.productos p using _dup d where p.codigo = d.codigo_dup;

-- código nuevo (en dos pasos para que no choquen los códigos entre sí)
update public.productos p set codigo = '__inv_' || k.codigo, updated_at = now()
from _keep k where p.codigo = k.codigo_actual and k.codigo_actual <> k.codigo;
update public.productos set codigo = substring(codigo from 7) where codigo like '\_\_inv\_%';

-- productos del Excel que no estaban: se crean (valor 0, se ajusta en Admin -> Productos)
insert into public.productos (codigo, nombre, valor_unitario, codigo_barras)
select k.codigo, k.nombre_excel, 0, '' from _keep k where k.codigo_actual is null
on conflict (codigo) do nothing;

commit;

-- resultado: catálogo completo (los del Excel primero)
select p.codigo, p.nombre, p.valor_unitario, i.nombre_excel as nombre_en_inventario
from public.productos p left join (values
  ('101', 'ANTIOQUEÑO TRADICIONAL X 2000'),
  ('102', 'ANTIOQUEÑO TRADICIONAL TETRA X 1050'),
  ('103', 'ANTIOQUEÑO TRADICIONAL X 1000'),
  ('104', 'ANTIOQUEÑO TRADICIONAL X 750'),
  ('105', 'ANTIOQUEÑO TRADICIONAL X 375'),
  ('109', 'AGTE ANTIOQUEÑO HERENCIA 750 ML'),
  ('201', 'ANTIOQUEÑO SIN AZUCAR X 2000'),
  ('202', 'ANTIOQUEÑO SIN AZUCAR TETRA X 1050'),
  ('203', 'ANTIOQUEÑO SIN AZUCAR LIT VIDRIO X 1000'),
  ('204', 'ANTIOQUEÑO SIN AZUCAR X 750'),
  ('205', 'ANTIOQUEÑO SIN AZUCAR X 375'),
  ('206', 'ANTIOQUEÑO SIN AZUCAR PET X 375'),
  ('209', 'ANTIOQUEÑO SIN AZUCAR TETRA X 260'),
  ('211', 'AGUARDIENTE REAL SILVER 1493 X 750'),
  ('215', 'AGTE SIN AZ 29° HERENCIA 750 ML'),
  ('301', 'RON MEDELLIN 3 AÑOS X 2000'),
  ('302', 'RON MEDELLIN 3 AÑOS TETRA X 1050 ML'),
  ('303', 'RON MEDELLIN 3 AÑO LITRO VIDRIO X 1000'),
  ('304', 'RON MEDELLIN 3 AÑOS X 750'),
  ('305', 'RON MEDELLIN 3 AÑOS X 375'),
  ('306', 'RON MEDELLIN 3 AÑOS PET X 375'),
  ('307', 'RON MEDELLIN 3 AÑOS TETRABRICK X 260'),
  ('309', 'RON MEDELLIN SIN AZUCAR 5A X 750'),
  ('310', 'RON MEDELLIN SIN AZUCAR 5A X 375'),
  ('311', 'RON 8 AÑOS X 750'),
  ('312', 'RON 8 AÑOS X 375'),
  ('313', 'RON 12 AÑOS X 750'),
  ('314', 'RON MEDELLIN DORADO X 750'),
  ('315', 'RON MEDELLIN DORADO X 375'),
  ('317', 'RON MEDELLIN GRAN SOLERA 750 ML'),
  ('1002', 'COMBO 2 MARZO-MAYO 2026'),
  ('1009', 'COMBO 9 MARZO-MAYO 2026'),
  ('1013', 'COMBO 13'),
  ('1014', 'COMBO 14'),
  ('1015', 'COMBO 15'),
  ('1016', 'COMBO 16'),
  ('1017', 'COMBO 17'),
  ('1018', 'COMBO 18'),
  ('1021', 'C21 PAGUE 3 LLEVE 4 ASA 24 260 ML'),
  ('1022', 'C22 PAGUE 3 LLEVE 4 AASA 260 ML'),
  ('1023', 'C23 PAGUE 3 LLEVE 4 RM3A 260 ML'),
  ('1024', 'C24 21 ASA24 1050+3 REAL24 1050 GR 6 ASA'),
  ('1025', 'C25 6 ASA24 1750 + 2 LRM 750 GR 3 ASA24'),
  ('1207', 'AASA 2000 ML GRATIS 2 AASA 260 ML'),
  ('1515', 'ESTUCHE 2X1 REAL 24° SIN AZUCAR 750 ML'),
  ('1518', 'ESTUCHE 2X1 REAL 24° TETRA 1050 ML')
) as i(codigo, nombre_excel) on i.codigo = p.codigo
order by (i.codigo is null), case when p.codigo ~ '^\d+$' then lpad(p.codigo, 8, '0') else p.codigo end;
