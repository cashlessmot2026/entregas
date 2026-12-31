-- =====================================================================
--  Rutas LICONSUMAR v3 — Esquema para el proyecto Supabase NUEVO
--  Ejecutar completo en: Supabase → SQL Editor → New query → Run
--  Es seguro ejecutarlo varias veces.
--
--  SEGURIDAD: las tablas tienen RLS activo y SIN políticas, es decir, la llave pública
--  (publishable/anon) NO puede leer ni escribir nada directamente. Todo pasa por las
--  funciones de abajo (SECURITY DEFINER) que validan la contraseña del admin
--  o el usuario + PIN del auxiliar en el servidor. Las contraseñas se guardan con hash (bcrypt).
--
--  Contraseña inicial del administrador: 1234 (se cambia desde Configuración en la app).
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- Normaliza nombres para compararlos (mayúsculas, sin tildes, sin espacios dobles)
create or replace function public.norm_txt(t text) returns text
language sql immutable as $$
  select trim(regexp_replace(upper(translate(coalesce(t, ''), 'áéíóúÁÉÍÓÚñÑüÜ', 'aeiouAEIOUnNuU')), '\s+', ' ', 'g'))
$$;

-- ---------------------------------------------------------------------
-- Configuración (hash de la contraseña del admin)
-- ---------------------------------------------------------------------
create table if not exists public.app_config (
  key   text primary key,
  value text not null
);
insert into public.app_config (key, value)
values ('admin_pass_hash', extensions.crypt('1234', extensions.gen_salt('bf')))
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- AUXILIARES (los crea el admin: usuario + PIN de 4 dígitos)
-- El nombre debe coincidir con "Nombre conductor" del archivo de ruta.
-- ---------------------------------------------------------------------
create table if not exists public.auxiliares (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  nombre       text not null,
  nombre_norm  text generated always as (public.norm_txt(nombre)) stored,
  usuario      text not null,
  pin_hash     text,             -- null = aún sin PIN (el admin lo asigna al editar)
  telefono     text,
  activo       boolean not null default true
);
alter table public.auxiliares alter column pin_hash drop not null;
create unique index if not exists auxiliares_usuario_uq on public.auxiliares (lower(usuario));
create unique index if not exists auxiliares_nombre_uq  on public.auxiliares (nombre_norm);

-- ---------------------------------------------------------------------
-- RUTAS: una por planilla (la sube el admin; el auxiliar la ve al entrar)
-- ---------------------------------------------------------------------
create table if not exists public.rutas (
  id                    uuid primary key default gen_random_uuid(),
  created_at            timestamptz not null default now(),
  fecha                 date,
  planilla              text not null default '',
  placa                 text,
  conductor             text,
  conductor_norm        text generated always as (public.norm_txt(conductor)) stored,
  auxiliar_id           uuid references public.auxiliares(id) on delete set null,
  estado                text not null default 'asignada' check (estado in ('asignada', 'en_curso', 'cerrada')),
  cerrada_at            timestamptz,
  actualizado_at        timestamptz,
  valor_total_planilla  numeric(14,2) default 0,
  total_a_legalizar     numeric(14,2) default 0,
  total_efectivo        numeric(14,2) default 0,
  cuadre                jsonb
);
create index if not exists rutas_fecha_idx on public.rutas (fecha);
create index if not exists rutas_aux_idx   on public.rutas (auxiliar_id);

-- ---------------------------------------------------------------------
-- FACTURAS de cada ruta (las crea el admin con el archivo; el auxiliar las completa)
-- ---------------------------------------------------------------------
create table if not exists public.facturas (
  id                   uuid primary key default gen_random_uuid(),
  created_at           timestamptz not null default now(),
  ruta_id              uuid not null references public.rutas(id) on delete cascade,
  numero_factura       text not null,
  fecha                date,
  planilla             text,
  sucursal_despacho    text,
  cliente              text,
  vendedor             text,
  direccion            text,
  barrio               text,
  ciudad               text,
  telefono             text,
  valor_factura        numeric(14,2) default 0,
  descuentos           jsonb default '[]'::jsonb,
  total_descuentos     numeric(14,2) default 0,
  retencion            numeric(14,2) default 0,
  saldo_favor          numeric(14,2) default 0,
  valor_devuelto       numeric(14,2) default 0,
  forma_pago           text,
  mixto_transferencia  numeric(14,2) default 0,
  mixto_efectivo       numeric(14,2) default 0,
  comprobante_pago     text,
  estado_entrega       text not null default 'OK' check (estado_entrega in ('OK', 'Dev Parcial', 'Dev Total', 'Reenvío')),
  causal               text,
  valor_pagado         numeric(14,2) default 0,
  firma_digital        text,
  observaciones        text,
  confirmada           boolean not null default false,
  obsequio             boolean not null default false,   -- entrega de combos u obsequios (requiere firma)
  obsequio_detalle     text,
  lat                  double precision,                 -- GPS del cliente al entregar (opcional)
  lng                  double precision,
  entregada_at         timestamptz,
  unique (ruta_id, numero_factura)
);
-- datos de la plantilla de ruta (razón social del cliente, cantidad y valor neto de la factura)
alter table public.facturas add column if not exists razon_social text;
alter table public.facturas add column if not exists cantidad_inv numeric(14,2);
alter table public.facturas add column if not exists valor_neto   numeric(14,2);
-- productos de la factura: [{"codigo","nombre","cantidad","valor"}] (valor = total de la línea; codigo = el del catálogo)
alter table public.facturas add column if not exists productos    jsonb;
-- dinero contado en la calculadora al terminar la ruta: {"billetes":{"50000":3},"total":150000}
alter table public.rutas    add column if not exists efectivo_contado jsonb;
alter table public.facturas add column if not exists reenvio_at   timestamptz; -- desde cuándo está en Reenvío
create index if not exists facturas_ruta_idx    on public.facturas (ruta_id);
create index if not exists facturas_numero_idx  on public.facturas (numero_factura);
create index if not exists facturas_cliente_idx on public.facturas (public.norm_txt(cliente));

-- ---------------------------------------------------------------------
-- DEVOLUCIONES (con auxiliar, fecha, planilla y vehículo para el análisis)
-- ---------------------------------------------------------------------
create table if not exists public.devoluciones (
  id                uuid primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  ruta_id           uuid not null references public.rutas(id) on delete cascade,
  auxiliar_id       uuid references public.auxiliares(id) on delete set null,
  auxiliar          text,
  tipo              text,            -- 'parcial' | 'total' | 'manual'
  fecha             date,
  placa             text,
  planilla          text,
  cliente           text,
  factura           text,
  asesor_comercial  text,
  causal            text,
  codigo_producto   text,
  descripcion       text,
  cantidad          numeric(12,2),
  valor             numeric(14,2) default 0,
  firma_cliente     text
);
create index if not exists devoluciones_ruta_idx on public.devoluciones (ruta_id);

create table if not exists public.reenvios (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  ruta_id         uuid not null references public.rutas(id) on delete cascade,
  numero_factura  text,
  valor_total     numeric(14,2) default 0,
  fecha           date
);
create index if not exists reenvios_ruta_idx on public.reenvios (ruta_id);
-- datos del registro de reenvío (cliente, vendedor, forma de pago, estado, observaciones): no suman al cuadre
alter table public.reenvios add column if not exists detalle jsonb not null default '{}'::jsonb;

-- Última ubicación GPS conocida de cada cliente (para el botón "Navegar")
create table if not exists public.clientes_gps (
  nombre_norm  text primary key,
  nombre       text,
  lat          double precision not null,
  lng          double precision not null,
  direccion    text,
  updated_at   timestamptz not null default now()
);

-- Catálogo de productos (lo administra el admin; los auxiliares lo consultan para las devoluciones)
create table if not exists public.productos (
  codigo          text primary key,
  nombre          text not null,
  nombre_norm     text generated always as (public.norm_txt(nombre)) stored,
  valor_unitario  numeric not null default 0,
  codigo_barras   text not null default '',
  updated_at      timestamptz not null default now()
);
create index if not exists productos_nombre_norm_idx on public.productos (nombre_norm);

-- Lista base (la misma que traía la app): se carga una sola vez
do $$
begin
  if not exists (select 1 from public.app_config where key = 'productos_inicializado') then
    insert into public.productos (codigo, nombre, valor_unitario) values
      ('P0001', 'ANTIOQUEÑO TRADICIONAL 2000 ML', 111900),
      ('P0002', 'ANTIOQUEÑO TRADICIONAL TETRA 1050 ML', 51412),
      ('P0003', 'ANTIOQUEÑO TRADICIONAL 1000 ML', 57554),
      ('P0004', 'ANTIOQUEÑO TRADICIONAL 750 ML', 44319),
      ('P0005', 'ANTIOQUEÑO TRADICIONAL 375 ML', 23373),
      ('P0006', 'ANTIOQUEÑO TRADICIONAL PET 375 ML', 23373),
      ('P0007', 'ANTIOQUEÑO TRADICIONAL TETRA 260 ML', 16288),
      ('P0008', 'ANTIOQUEÑO TRADICIONAL HERENCIA 750ML', 79460),
      ('P0009', 'ANTIOQUEÑO SIN AZUCAR 2000 ML', 116200),
      ('P0010', 'ANTIOQUEÑO SIN AZUCAR TETRA 1050 ML', 55350),
      ('P0011', 'ANTIOQUEÑO SIN AZUCAR LIT VIDRIO 1000 ML', 60951),
      ('P0012', 'ANTIOQUEÑO SIN AZUCAR 750 ML', 46200),
      ('P0013', 'ANTIOQUEÑO SIN AZUCAR 375 ML', 24036),
      ('P0014', 'ANTIOQUEÑO SIN AZUCAR PET 375 ML', 24036),
      ('P0015', 'ANTIOQUEÑO SIN AZUCAR TETRA 260 ML', 17170),
      ('P0016', 'ANTIOQUEÑO SIN AZUCAR HERENCIA 750ML', 79520),
      ('P0017', 'ANTIOQUEÑO SIN AZUCAR 24° 1750 ML', 90000),
      ('P0018', 'ANTIOQUEÑO SIN AZUCAR 24° TETRA 1050 ML', 51600),
      ('P0019', 'ANTIOQUEÑO SIN AZUCAR 24° LIT VIDRIO 1000 ML', 55000),
      ('P0020', 'ANTIOQUEÑO SIN AZUCAR 24° 750 ML', 42500),
      ('P0021', 'ANTIOQUEÑO SIN AZUCAR 24° 375 ML', 22000),
      ('P0022', 'ANTIOQUEÑO SIN AZUCAR 24° PET 375 ML', 22000),
      ('P0023', 'ANTIOQUEÑO SIN AZUCAR 24° TETRA 260 ML', 14156),
      ('P0024', 'ANTIOQUEÑO SIN AZUCAR 24° HERENCIA 750ML', 77500),
      ('P0025', 'ANTIOQUEÑO REAL SILVER 750 ML', 67501),
      ('P0026', 'ANTIOQUEÑO REAL 24° SIN AZÚCAR TETRA 1050 ML', 47099),
      ('P0027', 'ANTIOQUEÑO REAL 24° SIN AZÚCAR 750 ML', 39620),
      ('P0028', 'ANTIOQUEÑO REAL 24° SIN AZÚCAR 375 ML', 21096),
      ('P0029', 'RON MEDELLIN 3 AÑOS 2000 ML', 119500),
      ('P0030', 'RON MEDELLIN 3 AÑOS TETRA 1050 ML', 56531),
      ('P0031', 'RON MEDELLIN 3 AÑO LITRO VIDRIO 1000 ML', 60390),
      ('P0032', 'RON MEDELLIN 3 AÑOS 750 ML', 47749),
      ('P0033', 'RON MEDELLIN 3 AÑOS 375 ML', 24450),
      ('P0034', 'RON MEDELLIN 3 AÑOS PET 375 ML', 24450),
      ('P0035', 'RON MEDELLIN 3 AÑOS TETRA 260 ML', 16479),
      ('P0036', 'RON MEDELLIN SIN AZUCAR 5A 750 ML', 56150),
      ('P0037', 'RON MEDELLIN SIN AZUCAR 5A 375 ML', 28951),
      ('P0038', 'RON 8 AÑOS 750 ML', 75951),
      ('P0039', 'RON 8 AÑOS 375 ML', 40149),
      ('P0040', 'RON 12 AÑOS 750 ML', 87500),
      ('P0041', 'RON MEDELLIN DOS MADERAS 18 AÑOS 750 ML', 263841),
      ('P0042', 'RON MEDELLIN GRAN SOLERA 19 AÑOS 750 ML', 208953),
      ('P0043', 'RON DORADO 750 ML', 45400),
      ('P0044', 'RON DORADO 375 ML', 23400),
      ('P0045', 'LICOR DE RON MEDELLIN 750 ML', 35848),
      ('P0046', 'LICOR DE RON MEDELLIN 375 ML', 19292)
    on conflict (codigo) do nothing;
    insert into public.app_config (key, value) values ('productos_inicializado', 'si') on conflict (key) do nothing;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- RLS: activo y sin políticas → la llave pública no accede a las tablas.
-- ---------------------------------------------------------------------
alter table public.app_config   enable row level security;
alter table public.auxiliares   enable row level security;
alter table public.rutas        enable row level security;
alter table public.facturas     enable row level security;
alter table public.devoluciones enable row level security;
alter table public.reenvios     enable row level security;
alter table public.clientes_gps enable row level security;
alter table public.productos    enable row level security;

-- =====================================================================
--  FUNCIONES INTERNAS (no expuestas)
-- =====================================================================
create or replace function public._check_admin(p_pass text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from public.app_config where key = 'admin_pass_hash' and value = crypt(coalesce(p_pass, ''), value)) then
    raise exception 'Contraseña de administrador incorrecta' using errcode = '28000';
  end if;
end $$;

create or replace function public._check_aux(p_usuario text, p_pin text) returns public.auxiliares
language plpgsql security definer set search_path = public, extensions as $$
declare a public.auxiliares;
begin
  select * into a from public.auxiliares where lower(usuario) = lower(trim(coalesce(p_usuario, ''))) and activo;
  if a.id is not null and a.pin_hash is null then
    raise exception 'Tu usuario aún no tiene PIN. Pídele al administrador que te lo asigne.' using errcode = '28000';
  end if;
  if a.id is null or a.pin_hash <> crypt(coalesce(p_pin, ''), a.pin_hash) then
    raise exception 'Usuario o PIN incorrecto' using errcode = '28000';
  end if;
  return a;
end $$;

-- Usuario sugerido a partir del nombre (APELLIDO + inicial del nombre), único
create or replace function public._usuario_unico(p_nombre text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare w text[]; base text; u text; n int := 1;
begin
  w := string_to_array(public.norm_txt(p_nombre), ' ');
  base := lower(regexp_replace(coalesce(w[1], 'aux'), '[^A-Za-z0-9]', '', 'g'))
       || lower(left(regexp_replace(coalesce(w[3], w[2], ''), '[^A-Za-z0-9]', '', 'g'), 1));
  if length(base) < 3 then base := base || 'aux'; end if;
  u := base;
  while exists (select 1 from public.auxiliares where lower(usuario) = u) loop
    n := n + 1; u := base || n;
  end loop;
  return u;
end $$;

-- Crea (sin PIN) un auxiliar por cada conductor de las rutas que todavía no existe
create or replace function public._autocrear_auxiliares() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare c record; v_creados jsonb := '[]'::jsonb; v_user text;
begin
  for c in
    select distinct on (conductor_norm) conductor, conductor_norm from public.rutas
    where coalesce(conductor, '') <> '' and auxiliar_id is null
      and not exists (select 1 from public.auxiliares a where a.nombre_norm = rutas.conductor_norm)
  loop
    v_user := public._usuario_unico(c.conductor);
    insert into public.auxiliares (nombre, usuario, pin_hash, activo) values (upper(trim(c.conductor)), v_user, null, true);
    v_creados := v_creados || jsonb_build_object('nombre', upper(trim(c.conductor)), 'usuario', v_user);
  end loop;
  return v_creados;
end $$;

-- Asigna a su auxiliar las rutas cuyo conductor coincide con el nombre de un auxiliar
create or replace function public._reasignar_rutas() returns void
language sql security definer set search_path = public as $$
  update public.rutas r set auxiliar_id = a.id
  from public.auxiliares a
  where r.auxiliar_id is null and r.conductor_norm = a.nombre_norm;
$$;

revoke all on function public._check_admin(text)        from public, anon, authenticated;
revoke all on function public._check_aux(text, text)    from public, anon, authenticated;
revoke all on function public._reasignar_rutas()        from public, anon, authenticated;
revoke all on function public._usuario_unico(text)      from public, anon, authenticated;
revoke all on function public._autocrear_auxiliares()   from public, anon, authenticated;

-- =====================================================================
--  ADMINISTRADOR
-- =====================================================================
create or replace function public.admin_login(p_pass text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  return exists (select 1 from public.app_config where key = 'admin_pass_hash' and value = crypt(coalesce(p_pass, ''), value));
end $$;

create or replace function public.admin_cambiar_pass(p_pass text, p_nueva text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_admin(p_pass);
  if length(coalesce(p_nueva, '')) < 4 then raise exception 'La contraseña debe tener mínimo 4 caracteres'; end if;
  update public.app_config set value = crypt(p_nueva, gen_salt('bf')) where key = 'admin_pass_hash';
  return true;
end $$;

-- ----- Auxiliares -----
create or replace function public.admin_listar_auxiliares(p_pass text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_admin(p_pass);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id, 'nombre', a.nombre, 'usuario', a.usuario, 'telefono', a.telefono,
      'activo', a.activo, 'created_at', a.created_at, 'tiene_pin', a.pin_hash is not null,
      'rutas', (select count(*) from public.rutas r where r.auxiliar_id = a.id)
    ) order by a.nombre)
    from public.auxiliares a
  ), '[]'::jsonb);
end $$;

-- p_id null = crear; p_pin vacío al editar = no cambiar el PIN
create or replace function public.admin_guardar_auxiliar(
  p_pass text, p_id uuid, p_nombre text, p_usuario text, p_pin text, p_telefono text, p_activo boolean
) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid;
begin
  perform public._check_admin(p_pass);
  if length(trim(coalesce(p_nombre, ''))) < 3 then raise exception 'Escribe el nombre completo del auxiliar'; end if;
  if length(trim(coalesce(p_usuario, ''))) < 3 then raise exception 'El usuario debe tener mínimo 3 caracteres'; end if;
  if p_id is null then
    if coalesce(p_pin, '') <> '' and p_pin !~ '^\d{4}$' then raise exception 'El PIN debe tener exactamente 4 dígitos'; end if;
    insert into public.auxiliares (nombre, usuario, pin_hash, telefono, activo)
    values (upper(trim(p_nombre)), lower(trim(p_usuario)),
            case when coalesce(p_pin, '') <> '' then crypt(p_pin, gen_salt('bf')) end, nullif(trim(p_telefono), ''), coalesce(p_activo, true))
    returning id into v_id;
  else
    if coalesce(p_pin, '') <> '' and p_pin !~ '^\d{4}$' then raise exception 'El PIN debe tener exactamente 4 dígitos'; end if;
    update public.auxiliares set
      nombre   = upper(trim(p_nombre)),
      usuario  = lower(trim(p_usuario)),
      telefono = nullif(trim(p_telefono), ''),
      activo   = coalesce(p_activo, activo),
      pin_hash = case when coalesce(p_pin, '') <> '' then crypt(p_pin, gen_salt('bf')) else pin_hash end
    where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Auxiliar no encontrado'; end if;
  end if;
  perform public._reasignar_rutas();
  return v_id;
exception when unique_violation then
  raise exception 'Ya existe un auxiliar con ese usuario o ese nombre';
end $$;

-- p_items: [{"nombre":"...","usuario":"...","pin":"1234","telefono":"..."}]
create or replace function public.admin_importar_auxiliares(p_pass text, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare it jsonb; creados int := 0; actualizados int := 0; errores jsonb := '[]'::jsonb; v_id uuid; v_exist uuid;
begin
  perform public._check_admin(p_pass);
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    begin
      select id into v_exist from public.auxiliares where lower(usuario) = lower(trim(it->>'usuario'));
      v_id := public.admin_guardar_auxiliar(p_pass, v_exist, it->>'nombre', it->>'usuario', it->>'pin', it->>'telefono', true);
      if v_exist is null then creados := creados + 1; else actualizados := actualizados + 1; end if;
    exception when others then
      errores := errores || jsonb_build_object('usuario', it->>'usuario', 'nombre', it->>'nombre', 'error', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('creados', creados, 'actualizados', actualizados, 'errores', errores);
end $$;

create or replace function public.admin_eliminar_auxiliar(p_pass text, p_id uuid) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_admin(p_pass);
  delete from public.auxiliares where id = p_id;
  return true;
end $$;

-- ----- Productos del archivo de rutas -----
-- Clave para reconocer el mismo producto aunque el archivo lo escriba distinto al catálogo:
-- "AASA 24 TETRA 1050" = "ANTIOQUEÑO SIN AZUCAR 24° TETRA 1050 ML". Quita palabras que no distinguen
-- (ML, X, MEDELLIN, VIDRIO...) y ordena las demás. La presentación (375, 750, PET, TETRA, DEG...) siempre cuenta.
create or replace function public._producto_clave(p_nombre text) returns text
language plpgsql immutable set search_path = public as $$
declare t text := public.norm_txt(p_nombre);
begin
  t := ' ' || regexp_replace(t, '[^A-Z0-9]+', ' ', 'g') || ' ';
  t := regexp_replace(t, '\mX(\d{3,4})\M', ' \1 ', 'g');
  t := regexp_replace(t, '\m(\d{3,4})ML\M', ' \1 ', 'g');
  t := regexp_replace(t, '\mAASA(\d*)\M', ' ANTIOQUENO SIN AZUCAR \1 ', 'g');
  t := regexp_replace(t, '\m(AGTE|AGUARDIENTE)\M', ' ANTIOQUENO ', 'g');
  t := regexp_replace(t, '\mSIN AZ\M', ' SIN AZUCAR ', 'g');
  t := regexp_replace(t, '\mTETRABRICK\M', ' TETRA ', 'g');
  t := regexp_replace(t, '\mANO\M', ' ANOS ', 'g');
  if t ~ '\mDOS MADERAS\M' then t := regexp_replace(t, '\m(18|35|ANOS|750)\M', ' ', 'g'); end if;
  if t ~ '\mGRAN SOLERA\M' then t := regexp_replace(t, '\m(19|ANOS)\M', ' ', 'g'); end if;
  if t ~ '\mHERENCIA\M' then t := regexp_replace(t, '\m29\M', ' ', 'g'); end if;
  if t ~ '\mSILVER\M' then t := regexp_replace(t, '\m1493\M', ' ', 'g'); end if;
  t := regexp_replace(t, '\m(ML|X|DE|MEDELLIN|LIT|LITRO|VIDRIO|TRADICIONAL)\M', ' ', 'g');
  return (select string_agg(distinct w, ' ' order by w) from regexp_split_to_table(trim(t), '\s+') w where w <> '');
end $$;

-- Código del catálogo para un nombre del archivo (null = no está): primero el nombre exacto, luego la clave
create or replace function public._producto_de(p_nombre text) returns text
language sql stable security definer set search_path = public, extensions as $$
  select p.codigo from public.productos p
  where p.nombre_norm = public.norm_txt(p_nombre) or public._producto_clave(p.nombre) = public._producto_clave(p_nombre)
  order by (p.nombre_norm = public.norm_txt(p_nombre)) desc, (p.valor_unitario > 0) desc, p.codigo
  limit 1
$$;

-- Vista previa: qué productos del archivo ya están en el catálogo. p_nombres: ["AASA 24 TETRA 1050", ...]
create or replace function public.admin_revisar_productos(p_pass text, p_nombres jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_admin(p_pass);
  return coalesce((
    select jsonb_agg(jsonb_build_object('nombre', x.nombre, 'codigo', p.codigo, 'catalogo', p.nombre, 'valor_unitario', p.valor_unitario))
    from (select n as nombre, public._producto_de(n) as codigo from jsonb_array_elements_text(coalesce(p_nombres, '[]'::jsonb)) n) x
    left join public.productos p on p.codigo = x.codigo), '[]'::jsonb);
end $$;

-- Agrega al catálogo los productos del archivo que no están. Precio = valor de la línea / unidades; si el producto
-- sale con varios precios se toma el mayor (los menores traen descuento). A los que ya están no se les cambia
-- el precio, salvo que lo tengan en 0. Devuelve { creados, con_precio, codigos: { nombre: codigo } }.
create or replace function public._registrar_productos(p_rutas jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare it record; v_cod text; v_creados jsonb := '[]'::jsonb; v_precio jsonb := '[]'::jsonb; v_codigos jsonb := '{}'::jsonb;
begin
  for it in
    select trim(x.nombre) as nombre, coalesce(max(round(x.valor / nullif(x.cantidad, 0))), 0) as precio
    from jsonb_array_elements(coalesce(p_rutas, '[]'::jsonb)) r
    cross join lateral jsonb_array_elements(case when jsonb_typeof(r->'facturas') = 'array' then r->'facturas' else '[]'::jsonb end) f
    cross join lateral jsonb_to_recordset(case when jsonb_typeof(f->'productos') = 'array' then f->'productos' else '[]'::jsonb end)
      as x(nombre text, cantidad numeric, valor numeric)
    where trim(coalesce(x.nombre, '')) <> ''
    group by trim(x.nombre) order by trim(x.nombre)
  loop
    v_cod := public._producto_de(it.nombre);
    if v_cod is null then
      v_cod := public._producto_codigo_nuevo();
      insert into public.productos (codigo, nombre, valor_unitario) values (v_cod, it.nombre, greatest(it.precio, 0));
      v_creados := v_creados || jsonb_build_object('codigo', v_cod, 'nombre', it.nombre, 'valor_unitario', greatest(it.precio, 0));
    elsif it.precio > 0 then
      update public.productos set valor_unitario = it.precio, updated_at = now() where codigo = v_cod and coalesce(valor_unitario, 0) = 0;
      if found then v_precio := v_precio || jsonb_build_object('codigo', v_cod, 'nombre', it.nombre, 'valor_unitario', it.precio); end if;
    end if;
    v_codigos := v_codigos || jsonb_build_object(it.nombre, v_cod);
  end loop;
  return jsonb_build_object('creados', v_creados, 'con_precio', v_precio, 'codigos', v_codigos);
end $$;
-- Pone a cada producto de la factura el código del catálogo. null si la factura no trae productos
create or replace function public._con_codigos(p_productos jsonb, p_codigos jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_agg(p.v || jsonb_build_object('codigo', p_codigos->>trim(p.v->>'nombre')) order by p.n)
  from jsonb_array_elements(case when jsonb_typeof(p_productos) = 'array' then p_productos else '[]'::jsonb end) with ordinality p(v, n)
$$;
revoke all on function public._con_codigos(jsonb, jsonb)  from public, anon, authenticated;
revoke all on function public._producto_clave(text)       from public, anon, authenticated;
revoke all on function public._producto_de(text)          from public, anon, authenticated;
revoke all on function public._registrar_productos(jsonb) from public, anon, authenticated;

-- ----- Rutas -----
-- p_rutas: [{"fecha":"2026-10-22","placa":"BHK744","conductor":"...","planilla":"1PL-00004878",
--            "facturas":[{"numero":"FVE-1","cliente":"...","sucursal":"...","vendedor":"...","fecha":"2026-10-22"}]}]
create or replace function public.admin_cargar_rutas(p_pass text, p_rutas jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r jsonb; v_ruta uuid; v_estado text; v_fecha date; v_nuevas int := 0; v_actual int := 0;
  v_fact int := 0; v_n int; v_omit jsonb := '[]'::jsonb; v_sin jsonb := '[]'::jsonb; v_cond text; v_creados jsonb;
  v_prod jsonb; v_comp int := 0;
begin
  perform public._check_admin(p_pass);
  v_prod := public._registrar_productos(p_rutas);
  for r in select * from jsonb_array_elements(coalesce(p_rutas, '[]'::jsonb)) loop
    v_fecha := nullif(r->>'fecha', '')::date;
    v_cond  := coalesce(r->>'conductor', '');
    select id, estado into v_ruta, v_estado from public.rutas
      where planilla = coalesce(r->>'planilla', '')
        and fecha is not distinct from v_fecha
        and coalesce(placa, '') = coalesce(r->>'placa', '')
      limit 1;
    if v_ruta is not null and v_estado = 'cerrada' then
      -- ruta terminada: no se tocan valores, estados ni el cuadre; solo se completan los productos y la dirección que falten
      update public.facturas f set
        productos = public._con_codigos(x.productos, v_prod->'codigos'),
        direccion = coalesce(nullif(f.direccion, ''), nullif(x.direccion, '')),
        barrio = coalesce(nullif(f.barrio, ''), nullif(x.barrio, '')),
        ciudad = coalesce(nullif(f.ciudad, ''), nullif(x.ciudad, ''))
      from jsonb_to_recordset(r->'facturas') as x(numero text, direccion text, barrio text, ciudad text, productos jsonb)
      where f.ruta_id = v_ruta and f.numero_factura = x.numero and f.productos is null
        and public._con_codigos(x.productos, v_prod->'codigos') is not null;
      get diagnostics v_n = row_count;
      v_comp := v_comp + v_n;
      v_omit := v_omit || to_jsonb(coalesce(nullif(r->>'planilla', ''), r->>'placa'));
      continue;
    end if;
    if v_ruta is null then
      insert into public.rutas (fecha, planilla, placa, conductor)
      values (v_fecha, coalesce(r->>'planilla', ''), nullif(r->>'placa', ''), v_cond)
      returning id into v_ruta;
      v_nuevas := v_nuevas + 1;
    else
      update public.rutas set conductor = v_cond where id = v_ruta;
      v_actual := v_actual + 1;
    end if;

    insert into public.facturas (ruta_id, numero_factura, fecha, planilla, sucursal_despacho, cliente, vendedor,
                                 razon_social, cantidad_inv, valor_neto, valor_factura, direccion, barrio, ciudad, productos)
    select v_ruta, x.numero, nullif(x.fecha, '')::date, coalesce(r->>'planilla', ''), x.sucursal, x.cliente, x.vendedor,
           nullif(x.razon_social, ''), x.cantidad_inv, x.valor_neto, round(coalesce(x.valor_neto, 0)),
           nullif(x.direccion, ''), nullif(x.barrio, ''), nullif(x.ciudad, ''),
           public._con_codigos(x.productos, v_prod->'codigos')
    from jsonb_to_recordset(r->'facturas') as x(numero text, fecha text, sucursal text, cliente text, vendedor text,
                                                razon_social text, cantidad_inv numeric, valor_neto numeric,
                                                direccion text, barrio text, ciudad text, productos jsonb)
    where coalesce(x.numero, '') <> ''
    -- la factura ya estaba: solo se completa lo que le falte (razón social o productos)
    on conflict (ruta_id, numero_factura) do update set
      direccion = coalesce(nullif(public.facturas.direccion, ''), excluded.direccion),
      barrio = coalesce(nullif(public.facturas.barrio, ''), excluded.barrio),
      ciudad = coalesce(nullif(public.facturas.ciudad, ''), excluded.ciudad),
      productos = coalesce(public.facturas.productos, excluded.productos),
      razon_social = coalesce(excluded.razon_social, public.facturas.razon_social), cantidad_inv = excluded.cantidad_inv, valor_neto = excluded.valor_neto,
      valor_factura = case when coalesce(public.facturas.valor_factura, 0) = 0 then excluded.valor_factura else public.facturas.valor_factura end
      where (public.facturas.razon_social is null and excluded.razon_social is not null)
         or (public.facturas.productos is null and excluded.productos is not null);
    get diagnostics v_n = row_count;
    v_fact := v_fact + v_n;
  end loop;

  v_creados := public._autocrear_auxiliares();
  perform public._autocrear_vendedores();
  perform public._reasignar_rutas();

  select coalesce(jsonb_agg(distinct r2.conductor), '[]'::jsonb) into v_sin
  from public.rutas r2 where r2.auxiliar_id is null and r2.estado <> 'cerrada' and coalesce(r2.conductor, '') <> '';

  return jsonb_build_object('rutas_nuevas', v_nuevas, 'rutas_actualizadas', v_actual, 'facturas_nuevas', v_fact,
                            'omitidas_cerradas', v_omit, 'conductores_sin_auxiliar', v_sin, 'auxiliares_creados', v_creados,
                            'completadas_cerradas', v_comp,
                            'productos_creados', v_prod->'creados', 'productos_con_precio', v_prod->'con_precio');
end $$;

create or replace function public.admin_eliminar_ruta(p_pass text, p_id uuid) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_admin(p_pass);
  delete from public.rutas where id = p_id;
  return true;
end $$;

-- Listado de facturas con filtros (rango de fechas de la planilla, número, conductor, placa, cliente, estado)
create or replace function public.admin_facturas(
  p_pass text, p_desde date, p_hasta date, p_numero text, p_conductor text, p_placa text,
  p_cliente text, p_estado text, p_limit int default 200, p_offset int default 0
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_total bigint; v_rows jsonb;
begin
  perform public._check_admin(p_pass);
  select coalesce(jsonb_agg(x.j order by x.ord_fecha desc nulls last, x.ord_num), '[]'::jsonb), coalesce(max(x.total), 0)
  into v_rows, v_total
  from (
    select jsonb_build_object(
             'ruta_id', r.id, 'numero', f.numero_factura, 'fecha', r.fecha, 'planilla', r.planilla, 'placa', r.placa,
             'conductor', coalesce(a.nombre, r.conductor), 'cliente', f.cliente, 'vendedor', f.vendedor,
             'estado', case when f.confirmada then f.estado_entrega else 'Pendiente' end, 'confirmada', f.confirmada,
             'valor', f.valor_factura, 'valor_devuelto', f.valor_devuelto, 'valor_pagado', f.valor_pagado,
             'forma_pago', f.forma_pago, 'entregada_at', f.entregada_at, 'obsequio', f.obsequio) as j,
           r.fecha as ord_fecha, f.numero_factura as ord_num, count(*) over() as total
    from public.facturas f
    join public.rutas r on r.id = f.ruta_id
    left join public.auxiliares a on a.id = r.auxiliar_id
    where (p_desde is null or r.fecha >= p_desde)
      and (p_hasta is null or r.fecha <= p_hasta)
      and (coalesce(trim(p_numero), '') = '' or f.numero_factura ilike '%' || trim(p_numero) || '%')
      and (coalesce(trim(p_conductor), '') = '' or public.norm_txt(coalesce(a.nombre, r.conductor)) like '%' || public.norm_txt(p_conductor) || '%')
      and (coalesce(trim(p_placa), '') = '' or upper(coalesce(r.placa, '')) like '%' || upper(trim(p_placa)) || '%')
      and (coalesce(trim(p_cliente), '') = '' or public.norm_txt(f.cliente) like '%' || public.norm_txt(p_cliente) || '%')
      and (coalesce(p_estado, '') = '' or (case when f.confirmada then f.estado_entrega else 'Pendiente' end) = p_estado)
    order by r.fecha desc nulls last, f.numero_factura
    limit greatest(coalesce(p_limit, 200), 1) offset greatest(coalesce(p_offset, 0), 0)
  ) x;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

-- Detalle completo de una factura: novedades, descuentos, quién la entregó, cuándo, firma y comprobante
create or replace function public.admin_factura_detalle(p_pass text, p_ruta_id uuid, p_numero text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare res jsonb;
begin
  perform public._check_admin(p_pass);
  select to_jsonb(f) || jsonb_build_object(
      'ruta', jsonb_build_object('fecha', r.fecha, 'planilla', r.planilla, 'placa', r.placa, 'conductor', r.conductor,
                                 'auxiliar', coalesce(a.nombre, r.conductor), 'estado', r.estado, 'cerrada_at', r.cerrada_at),
      'devoluciones', coalesce((
        select jsonb_agg(jsonb_build_object('tipo', d.tipo, 'producto', d.descripcion, 'cantidad', d.cantidad,
                                            'valor', d.valor, 'causal', d.causal))
        from public.devoluciones d where d.ruta_id = f.ruta_id and d.factura = f.numero_factura), '[]'::jsonb))
  into res
  from public.facturas f
  join public.rutas r on r.id = f.ruta_id
  left join public.auxiliares a on a.id = r.auxiliar_id
  where f.ruta_id = p_ruta_id and f.numero_factura = p_numero;
  return res;
end $$;

-- Datos para el dashboard y los reportes (sin firmas ni fotos, para que sea liviano)
create or replace function public.admin_dataset(p_pass text, p_desde date, p_hasta date) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare res jsonb;
begin
  perform public._check_admin(p_pass);
  select jsonb_build_object(
    'rutas', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'fecha', r.fecha, 'planilla', r.planilla, 'placa', r.placa, 'conductor', r.conductor,
        'auxiliar_id', r.auxiliar_id, 'auxiliar', coalesce(a.nombre, r.conductor), 'estado', r.estado,
        'actualizado_at', r.actualizado_at, 'cerrada_at', r.cerrada_at,
        'total_a_legalizar', r.total_a_legalizar, 'total_efectivo', r.total_efectivo))
      from public.rutas r left join public.auxiliares a on a.id = r.auxiliar_id
      where (p_desde is null or r.fecha >= p_desde) and (p_hasta is null or r.fecha <= p_hasta)
    ), '[]'::jsonb),
    'facturas', coalesce((
      select jsonb_agg(jsonb_build_object(
        'ruta_id', f.ruta_id, 'numero', f.numero_factura, 'cliente', f.cliente, 'razon_social', f.razon_social, 'vendedor', f.vendedor,
        'estado', f.estado_entrega, 'confirmada', f.confirmada, 'valor', f.valor_factura,
        'valor_devuelto', f.valor_devuelto, 'valor_pagado', f.valor_pagado, 'forma_pago', f.forma_pago,
        'causal', f.causal, 'obsequio', f.obsequio, 'lat', f.lat, 'lng', f.lng, 'entregada_at', f.entregada_at))
      from public.facturas f join public.rutas r on r.id = f.ruta_id
      where (p_desde is null or r.fecha >= p_desde) and (p_hasta is null or r.fecha <= p_hasta)
    ), '[]'::jsonb),
    'devoluciones', coalesce((
      select jsonb_agg(jsonb_build_object(
        'ruta_id', d.ruta_id, 'auxiliar', coalesce(a.nombre, d.auxiliar), 'tipo', d.tipo, 'fecha', d.fecha,
        'placa', d.placa, 'planilla', d.planilla, 'cliente', d.cliente, 'factura', d.factura,
        'causal', d.causal, 'producto', d.descripcion, 'cantidad', d.cantidad, 'valor', d.valor))
      from public.devoluciones d
      join public.rutas r on r.id = d.ruta_id
      left join public.auxiliares a on a.id = d.auxiliar_id
      where (p_desde is null or r.fecha >= p_desde) and (p_hasta is null or r.fecha <= p_hasta)
    ), '[]'::jsonb)
  ) into res;
  return res;
end $$;

-- Ajustes de los indicadores (nombres cambiados, datos ocultos y registros manuales), en app_config
create or replace function public.admin_get_ajustes(p_pass text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v text;
begin
  perform public._check_admin(p_pass);
  select value into v from public.app_config where key = 'indicadores_ajustes';
  return coalesce(v::jsonb, '{}'::jsonb);
end $$;

create or replace function public.admin_set_ajustes(p_pass text, p_data jsonb) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_admin(p_pass);
  insert into public.app_config (key, value) values ('indicadores_ajustes', coalesce(p_data, '{}'::jsonb)::text)
  on conflict (key) do update set value = excluded.value;
  return true;
end $$;

-- =====================================================================
--  AUXILIAR
-- =====================================================================
create or replace function public.aux_login(p_usuario text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a public.auxiliares;
begin
  a := public._check_aux(p_usuario, p_pin);
  return jsonb_build_object('id', a.id, 'nombre', a.nombre, 'usuario', a.usuario);
end $$;

-- Rutas abiertas del auxiliar (y las terminadas en los últimos 7 días, para poder editarlas)
-- con sus facturas, avance, devoluciones y reenvíos (sin fotos de comprobante)
create or replace function public.aux_rutas(p_usuario text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a public.auxiliares;
begin
  a := public._check_aux(p_usuario, p_pin);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'fecha', r.fecha, 'planilla', r.planilla, 'placa', r.placa,
      'conductor', r.conductor, 'estado', r.estado, 'actualizado_at', r.actualizado_at,
      'efectivo_contado', r.efectivo_contado,
      'facturas', coalesce((
        select jsonb_agg(jsonb_build_object(
          'numero', f.numero_factura, 'fecha', f.fecha, 'planilla', f.planilla,
          'sucursal', f.sucursal_despacho, 'cliente', f.cliente, 'vendedor', f.vendedor,
          'direccion', f.direccion, 'barrio', f.barrio, 'ciudad', f.ciudad, 'telefono', f.telefono,
          'ref_lat', g.lat, 'ref_lng', g.lng,
          'valor_factura', f.valor_factura, 'descuentos', f.descuentos, 'retencion', f.retencion,
          'saldo_favor', f.saldo_favor, 'forma_pago', f.forma_pago, 'mixto_transferencia', f.mixto_transferencia,
          'mixto_efectivo', f.mixto_efectivo, 'estado_entrega', f.estado_entrega, 'causal', f.causal,
          'observaciones', f.observaciones, 'confirmada', f.confirmada, 'obsequio', f.obsequio,
          'obsequio_detalle', f.obsequio_detalle, 'lat', f.lat, 'lng', f.lng, 'entregada_at', f.entregada_at,
          'firma_digital', f.firma_digital, 'tiene_comprobante', f.comprobante_pago is not null,
          'razon_social', f.razon_social, 'cantidad_inv', f.cantidad_inv, 'valor_neto', f.valor_neto,
          'productos', f.productos
        ) order by f.created_at, f.numero_factura)
        from public.facturas f
        left join public.clientes_gps g on g.nombre_norm = public.norm_txt(f.cliente)
        where f.ruta_id = r.id
      ), '[]'::jsonb),
      'devoluciones', coalesce((
        select jsonb_agg(jsonb_build_object(
          'tipo', d.tipo, 'fecha', d.fecha, 'cliente', d.cliente, 'factura', d.factura, 'asesor', d.asesor_comercial,
          'causal', d.causal, 'codigo_producto', d.codigo_producto, 'descripcion', d.descripcion,
          'cantidad', d.cantidad, 'valor', d.valor, 'firma', d.firma_cliente))
        from public.devoluciones d where d.ruta_id = r.id
      ), '[]'::jsonb),
      'reenvios', coalesce((
        select jsonb_agg(jsonb_build_object('numero', z.numero_factura, 'valor', z.valor_total, 'fecha', z.fecha, 'detalle', z.detalle))
        from public.reenvios z where z.ruta_id = r.id
      ), '[]'::jsonb),
      -- facturas que el administrador quitó de esta ruta: el celular también debe quitarlas
      'quitadas', coalesce((select jsonb_agg(q.numero_factura) from public.facturas_quitadas q where q.ruta_id = r.id), '[]'::jsonb)
    ) order by r.fecha desc, r.created_at desc)
    from public.rutas r
    where r.auxiliar_id = a.id
      and (r.estado <> 'cerrada' or coalesce(r.actualizado_at, r.cerrada_at, r.created_at) > now() - interval '7 days')
  ), '[]'::jsonb);
end $$;

-- p_cerrar = true  → guarda todo y marca la ruta cerrada
-- p_cerrar = false → sincroniza el avance (sin firmas/fotos si vienen null, no se pisan)
-- p_data.reabrir = true (con p_cerrar = false) → el auxiliar reabrió una ruta terminada: vuelve a 'en_curso'
create or replace function public.aux_guardar_ruta(p_usuario text, p_pin text, p_data jsonb, p_cerrar boolean default true)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  a public.auxiliares; v_ruta uuid; v_r jsonb := p_data->'route'; v_est text;
  v_reabrir boolean := coalesce((p_data->>'reabrir')::boolean, false) and not coalesce(p_cerrar, true);
begin
  a := public._check_aux(p_usuario, p_pin);
  v_ruta := nullif(p_data->>'ruta_id', '')::uuid;
  if v_ruta is null then raise exception 'La ruta no tiene identificador'; end if;
  if exists (select 1 from public.rutas where id = v_ruta and auxiliar_id is not null and auxiliar_id <> a.id) then
    raise exception 'Esta ruta pertenece a otro auxiliar';
  end if;
  v_est := case when p_cerrar then 'cerrada' else 'en_curso' end;

  insert into public.rutas (id, fecha, planilla, placa, conductor, auxiliar_id, estado, cerrada_at, actualizado_at,
                            valor_total_planilla, total_a_legalizar, total_efectivo, cuadre, efectivo_contado)
  values (v_ruta, nullif(v_r->>'fecha', '')::date, coalesce(v_r->>'planilla', ''), nullif(v_r->>'placa', ''),
          coalesce(nullif(v_r->>'conductor', ''), a.nombre), a.id, v_est,
          case when p_cerrar then now() end, now(),
          coalesce((p_data->>'valor_total_planilla')::numeric, 0), coalesce((p_data->>'total_a_legalizar')::numeric, 0),
          coalesce((p_data->>'total_efectivo')::numeric, 0), p_data->'cuadre',
          case when jsonb_typeof(p_data->'efectivo_contado') = 'object' then p_data->'efectivo_contado' end)
  on conflict (id) do update set
    placa                = coalesce(nullif(v_r->>'placa', ''), public.rutas.placa),
    auxiliar_id          = coalesce(public.rutas.auxiliar_id, a.id),
    estado               = case when v_reabrir then 'en_curso' when public.rutas.estado = 'cerrada' or excluded.estado = 'cerrada' then 'cerrada' else excluded.estado end,
    cerrada_at           = case when v_reabrir then null else coalesce(public.rutas.cerrada_at, excluded.cerrada_at) end,
    actualizado_at       = now(),
    valor_total_planilla = excluded.valor_total_planilla,
    total_a_legalizar    = excluded.total_a_legalizar,
    total_efectivo       = excluded.total_efectivo,
    cuadre               = coalesce(excluded.cuadre, public.rutas.cuadre),
    efectivo_contado     = coalesce(excluded.efectivo_contado, public.rutas.efectivo_contado);

  insert into public.facturas (
    ruta_id, numero_factura, fecha, planilla, sucursal_despacho, cliente, vendedor, direccion, barrio, ciudad, telefono,
    valor_factura, descuentos, total_descuentos, retencion, saldo_favor, valor_devuelto, forma_pago,
    mixto_transferencia, mixto_efectivo, comprobante_pago, estado_entrega, causal, valor_pagado, firma_digital,
    observaciones, confirmada, obsequio, obsequio_detalle, lat, lng, entregada_at, razon_social, cantidad_inv, valor_neto, productos)
  select v_ruta, x.numero_factura, x.fecha, x.planilla, x.sucursal_despacho, x.cliente, x.vendedor, x.direccion, x.barrio, x.ciudad, x.telefono,
         coalesce(x.valor_factura, 0), coalesce(x.descuentos, '[]'::jsonb), coalesce(x.total_descuentos, 0), coalesce(x.retencion, 0),
         coalesce(x.saldo_favor, 0), coalesce(x.valor_devuelto, 0), x.forma_pago,
         coalesce(x.mixto_transferencia, 0), coalesce(x.mixto_efectivo, 0), x.comprobante_pago,
         coalesce(x.estado_entrega, 'OK'), x.causal, coalesce(x.valor_pagado, 0), x.firma_digital,
         x.observaciones, coalesce(x.confirmada, false), coalesce(x.obsequio, false), x.obsequio_detalle, x.lat, x.lng, x.entregada_at,
         nullif(x.razon_social, ''), x.cantidad_inv, x.valor_neto,
         case when jsonb_typeof(x.productos) = 'array' then x.productos end
  from jsonb_to_recordset(coalesce(p_data->'facturas', '[]'::jsonb)) as x(
    numero_factura text, fecha date, planilla text, sucursal_despacho text, cliente text, vendedor text, direccion text,
    barrio text, ciudad text, telefono text, valor_factura numeric, descuentos jsonb, total_descuentos numeric,
    retencion numeric, saldo_favor numeric, valor_devuelto numeric, forma_pago text, mixto_transferencia numeric,
    mixto_efectivo numeric, comprobante_pago text, estado_entrega text, causal text, valor_pagado numeric,
    firma_digital text, observaciones text, confirmada boolean, obsequio boolean, obsequio_detalle text,
    lat double precision, lng double precision, entregada_at timestamptz,
    razon_social text, cantidad_inv numeric, valor_neto numeric, productos jsonb)
  where coalesce(x.numero_factura, '') <> ''
  on conflict (ruta_id, numero_factura) do update set
    cliente = excluded.cliente, vendedor = excluded.vendedor,
    -- un celular que cargó la ruta antes de tener estos datos no los borra
    direccion = coalesce(nullif(excluded.direccion, ''), public.facturas.direccion),
    barrio = coalesce(nullif(excluded.barrio, ''), public.facturas.barrio),
    ciudad = coalesce(nullif(excluded.ciudad, ''), public.facturas.ciudad),
    productos = coalesce(public.facturas.productos, excluded.productos), telefono = excluded.telefono, valor_factura = excluded.valor_factura,
    descuentos = excluded.descuentos, total_descuentos = excluded.total_descuentos, retencion = excluded.retencion,
    saldo_favor = excluded.saldo_favor, valor_devuelto = excluded.valor_devuelto, forma_pago = excluded.forma_pago,
    mixto_transferencia = excluded.mixto_transferencia, mixto_efectivo = excluded.mixto_efectivo,
    comprobante_pago = coalesce(excluded.comprobante_pago, public.facturas.comprobante_pago),
    estado_entrega = excluded.estado_entrega, causal = excluded.causal, valor_pagado = excluded.valor_pagado,
    firma_digital = coalesce(excluded.firma_digital, public.facturas.firma_digital),
    observaciones = excluded.observaciones, confirmada = excluded.confirmada, obsequio = excluded.obsequio,
    obsequio_detalle = excluded.obsequio_detalle,
    lat = coalesce(excluded.lat, public.facturas.lat), lng = coalesce(excluded.lng, public.facturas.lng),
    entregada_at = coalesce(excluded.entregada_at, public.facturas.entregada_at),
    razon_social = coalesce(excluded.razon_social, public.facturas.razon_social),
    cantidad_inv = coalesce(excluded.cantidad_inv, public.facturas.cantidad_inv),
    valor_neto = coalesce(excluded.valor_neto, public.facturas.valor_neto);

  delete from public.devoluciones where ruta_id = v_ruta;
  insert into public.devoluciones (ruta_id, auxiliar_id, auxiliar, tipo, fecha, placa, planilla, cliente, factura,
                                   asesor_comercial, causal, codigo_producto, descripcion, cantidad, valor, firma_cliente)
  select v_ruta, a.id, a.nombre, d.tipo, d.fecha, nullif(v_r->>'placa', ''), coalesce(v_r->>'planilla', ''), d.cliente, d.factura,
         d.asesor, d.causal, d.codigo_producto, d.descripcion, d.cantidad, coalesce(d.valor, 0),
         coalesce(d.firma, (select f.firma_digital from public.facturas f where f.ruta_id = v_ruta and f.numero_factura = d.factura))
  from jsonb_to_recordset(coalesce(p_data->'devoluciones', '[]'::jsonb)) as d(
    tipo text, fecha date, cliente text, factura text, asesor text, causal text, codigo_producto text,
    descripcion text, cantidad numeric, valor numeric, firma text);

  delete from public.reenvios where ruta_id = v_ruta;
  insert into public.reenvios (ruta_id, numero_factura, valor_total, fecha, detalle)
  select v_ruta, z.numero, coalesce(z.valor, 0), z.fecha, coalesce(z.detalle, '{}'::jsonb)
  from jsonb_to_recordset(coalesce(p_data->'reenvios', '[]'::jsonb)) as z(numero text, valor numeric, fecha date, detalle jsonb);

  insert into public.clientes_gps (nombre_norm, nombre, lat, lng, direccion, updated_at)
  select distinct on (public.norm_txt(g.cliente)) public.norm_txt(g.cliente), g.cliente, g.lat, g.lng, g.direccion, now()
  from jsonb_to_recordset(coalesce(p_data->'facturas', '[]'::jsonb)) as g(cliente text, lat double precision, lng double precision, direccion text)
  where g.lat is not null and g.lng is not null and coalesce(g.cliente, '') <> ''
  order by public.norm_txt(g.cliente)
  on conflict (nombre_norm) do update set lat = excluded.lat, lng = excluded.lng, nombre = excluded.nombre,
    direccion = coalesce(nullif(excluded.direccion, ''), public.clientes_gps.direccion), updated_at = now();

  return jsonb_build_object('ok', true, 'ruta_id', v_ruta, 'reabierta', v_reabrir,
                            'estado', (select r.estado from public.rutas r where r.id = v_ruta),
                            'actualizado_at', (select r.actualizado_at from public.rutas r where r.id = v_ruta));
end $$;

-- =====================================================================
--  SEGUIMIENTO EN VIVO (opcional: lo activa el auxiliar desde su app)
-- =====================================================================
create table if not exists public.ubicaciones_vivo (
  auxiliar_id  uuid primary key references public.auxiliares(id) on delete cascade,
  placa        text,
  planilla     text,
  lat          double precision not null,
  lng          double precision not null,
  precision_m  numeric,
  velocidad    numeric,          -- km/h
  updated_at   timestamptz not null default now()
);
alter table public.ubicaciones_vivo enable row level security;

-- p_lat null = el auxiliar apagó el seguimiento (se borra su posición)
create or replace function public.aux_ubicacion(
  p_usuario text, p_pin text, p_placa text, p_planilla text,
  p_lat double precision, p_lng double precision, p_precision numeric, p_velocidad numeric
) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare a public.auxiliares;
begin
  a := public._check_aux(p_usuario, p_pin);
  if p_lat is null or p_lng is null then
    delete from public.ubicaciones_vivo where auxiliar_id = a.id;
    return true;
  end if;
  insert into public.ubicaciones_vivo (auxiliar_id, placa, planilla, lat, lng, precision_m, velocidad, updated_at)
  values (a.id, nullif(p_placa, ''), nullif(p_planilla, ''), p_lat, p_lng, p_precision, p_velocidad, now())
  on conflict (auxiliar_id) do update set placa = excluded.placa, planilla = excluded.planilla, lat = excluded.lat,
    lng = excluded.lng, precision_m = excluded.precision_m, velocidad = excluded.velocidad, updated_at = now();
  return true;
end $$;

-- Camiones que reportaron posición en los últimos p_minutos
create or replace function public.admin_ubicaciones(p_pass text, p_minutos int default 30) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_admin(p_pass);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'auxiliar', a.nombre, 'placa', u.placa, 'planilla', u.planilla, 'lat', u.lat, 'lng', u.lng,
      'precision', u.precision_m, 'velocidad', u.velocidad, 'updated_at', u.updated_at,
      'segundos', extract(epoch from (now() - u.updated_at))::int
    ) order by u.updated_at desc)
    from public.ubicaciones_vivo u join public.auxiliares a on a.id = u.auxiliar_id
    where u.updated_at > now() - make_interval(mins => greatest(p_minutos, 1))
  ), '[]'::jsonb);
end $$;


-- =====================================================================
--  ADMIN: detalle por auxiliar (cuadres, registros por día, fotos, mapa, devoluciones)
-- =====================================================================
-- Todas las rutas del auxiliar con su cuadre, facturas (sin fotos) y devoluciones
create or replace function public.admin_auxiliar_detalle(p_pass text, p_aux_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare res jsonb;
begin
  perform public._check_admin(p_pass);
  select jsonb_build_object(
    'auxiliar', (select jsonb_build_object('id', a.id, 'nombre', a.nombre, 'usuario', a.usuario, 'telefono', a.telefono, 'activo', a.activo)
                 from public.auxiliares a where a.id = p_aux_id),
    'rutas', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'fecha', r.fecha, 'planilla', r.planilla, 'placa', r.placa, 'conductor', r.conductor, 'estado', r.estado,
        'cerrada_at', r.cerrada_at, 'actualizado_at', r.actualizado_at,
        'valor_total_planilla', r.valor_total_planilla, 'total_a_legalizar', r.total_a_legalizar,
        'total_efectivo', r.total_efectivo, 'cuadre', r.cuadre, 'efectivo_contado', r.efectivo_contado,
        'facturas', coalesce((
          select jsonb_agg(jsonb_build_object(
            'numero', f.numero_factura, 'cliente', f.cliente, 'vendedor', f.vendedor, 'direccion', f.direccion,
            'razon_social', f.razon_social, 'cantidad_inv', f.cantidad_inv, 'valor_neto', f.valor_neto,
            'barrio', f.barrio, 'estado', f.estado_entrega, 'confirmada', f.confirmada, 'causal', f.causal,
            'valor', f.valor_factura, 'valor_devuelto', f.valor_devuelto, 'valor_pagado', f.valor_pagado,
            'forma_pago', f.forma_pago, 'observaciones', f.observaciones, 'obsequio', f.obsequio,
            'obsequio_detalle', f.obsequio_detalle, 'entregada_at', f.entregada_at,
            'lat', coalesce(f.lat, g.lat), 'lng', coalesce(f.lng, g.lng),
            'tiene_firma', f.firma_digital is not null, 'tiene_comprobante', f.comprobante_pago is not null
          ) order by f.entregada_at nulls last, f.numero_factura)
          from public.facturas f
          left join public.clientes_gps g on g.nombre_norm = public.norm_txt(f.cliente)
          where f.ruta_id = r.id), '[]'::jsonb),
        'devoluciones', coalesce((
          select jsonb_agg(jsonb_build_object(
            'tipo', d.tipo, 'fecha', d.fecha, 'cliente', d.cliente, 'factura', d.factura, 'asesor', d.asesor_comercial,
            'causal', d.causal, 'codigo_producto', d.codigo_producto, 'descripcion', d.descripcion,
            'cantidad', d.cantidad, 'valor', d.valor, 'tiene_firma', d.firma_cliente is not null))
          from public.devoluciones d where d.ruta_id = r.id), '[]'::jsonb),
        'reenvios', coalesce((
          select jsonb_agg(jsonb_build_object('numero', z.numero_factura, 'valor', z.valor_total, 'fecha', z.fecha, 'detalle', (z.detalle - 'comprobante')))
          from public.reenvios z where z.ruta_id = r.id), '[]'::jsonb)
      ) order by r.fecha desc nulls last, r.created_at desc)
      from public.rutas r where r.auxiliar_id = p_aux_id
    ), '[]'::jsonb)
  ) into res;
  return res;
end $$;

-- Fotos (firma del cliente y comprobante de pago) de una ruta: se piden aparte porque pesan
create or replace function public.admin_ruta_fotos(p_pass text, p_ruta_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_admin(p_pass);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'numero', f.numero_factura, 'cliente', f.cliente, 'estado', f.estado_entrega, 'entregada_at', f.entregada_at,
      'firma', f.firma_digital, 'comprobante', f.comprobante_pago) order by f.entregada_at nulls last, f.numero_factura)
    from public.facturas f
    where f.ruta_id = p_ruta_id and (f.firma_digital is not null or f.comprobante_pago is not null)
  ), '[]'::jsonb);
end $$;

-- Ubicación GPS de todos los clientes registrados
create or replace function public.admin_clientes_gps(p_pass text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_admin(p_pass);
  return coalesce((
    select jsonb_agg(jsonb_build_object('nombre', g.nombre, 'lat', g.lat, 'lng', g.lng, 'direccion', g.direccion, 'updated_at', g.updated_at)
                     order by g.nombre)
    from public.clientes_gps g
  ), '[]'::jsonb);
end $$;


-- Ubicación GPS de todos los clientes (para las tarjetas de Clientes y la pestaña Mapas del auxiliar)
create or replace function public.aux_clientes_gps(p_usuario text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_aux(p_usuario, p_pin);
  return coalesce((
    select jsonb_agg(jsonb_build_object('nombre', g.nombre, 'nombre_norm', g.nombre_norm, 'lat', g.lat, 'lng', g.lng,
                                        'direccion', g.direccion, 'updated_at', g.updated_at) order by g.nombre)
    from public.clientes_gps g
  ), '[]'::jsonb);
end $$;

-- El auxiliar ubica a un cliente moviendo el puntero en el mapa (factura o pestaña Mapas)
create or replace function public.aux_guardar_gps_cliente(p_usuario text, p_pin text, p_nombre text,
  p_lat double precision, p_lng double precision, p_direccion text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_n text := public.norm_txt(p_nombre);
begin
  perform public._check_aux(p_usuario, p_pin);
  if coalesce(v_n, '') = '' then raise exception 'Falta el nombre del cliente'; end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Coordenadas no válidas';
  end if;
  insert into public.clientes_gps (nombre_norm, nombre, lat, lng, direccion, updated_at)
  values (v_n, trim(p_nombre), p_lat, p_lng, nullif(trim(coalesce(p_direccion, '')), ''), now())
  on conflict (nombre_norm) do update set lat = excluded.lat, lng = excluded.lng, nombre = excluded.nombre,
    direccion = coalesce(excluded.direccion, public.clientes_gps.direccion), updated_at = now();
  return jsonb_build_object('ok', true, 'nombre', trim(p_nombre), 'nombre_norm', v_n, 'lat', p_lat, 'lng', p_lng);
end $$;

-- =====================================================================
--  PRODUCTOS
-- =====================================================================
create or replace function public._productos_json() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('codigo', p.codigo, 'nombre', p.nombre, 'valor_unitario', p.valor_unitario,
                                               'codigo_barras', p.codigo_barras, 'updated_at', p.updated_at) order by p.codigo), '[]'::jsonb)
  from public.productos p
$$;

-- Siguiente código libre P0001, P0002...
create or replace function public._producto_codigo_nuevo() returns text
language sql stable security definer set search_path = public, extensions as $$
  select 'P' || lpad((coalesce(max(substring(codigo from '^P(\d+)$')::int), 0) + 1)::text, 4, '0')
  from public.productos
$$;

create or replace function public.admin_productos(p_pass text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_admin(p_pass);
  return public._productos_json();
end $$;

-- p_codigo_ant vacío = producto nuevo; si no, se edita ese producto (se puede cambiar el código)
create or replace function public.admin_guardar_producto(p_pass text, p_codigo_ant text, p_codigo text, p_nombre text,
                                                         p_valor numeric, p_barras text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_cod text := upper(trim(coalesce(p_codigo, ''))); v_ant text := nullif(trim(coalesce(p_codigo_ant, '')), '');
begin
  perform public._check_admin(p_pass);
  if trim(coalesce(p_nombre, '')) = '' then raise exception 'El nombre del producto es obligatorio'; end if;
  if coalesce(p_valor, 0) < 0 then raise exception 'El valor unitario no puede ser negativo'; end if;
  if v_cod = '' then v_cod := coalesce(v_ant, public._producto_codigo_nuevo()); end if;
  if exists (select 1 from public.productos where codigo = v_cod and codigo is distinct from v_ant) then
    raise exception 'Ya existe un producto con el código %', v_cod;
  end if;
  if exists (select 1 from public.productos where nombre_norm = public.norm_txt(p_nombre) and codigo is distinct from v_ant) then
    raise exception 'Ya existe un producto con ese nombre';
  end if;
  if v_ant is null then
    insert into public.productos (codigo, nombre, valor_unitario, codigo_barras)
    values (v_cod, trim(p_nombre), coalesce(p_valor, 0), trim(coalesce(p_barras, '')));
  else
    update public.productos set codigo = v_cod, nombre = trim(p_nombre), valor_unitario = coalesce(p_valor, 0),
           codigo_barras = trim(coalesce(p_barras, '')), updated_at = now()
    where codigo = v_ant;
    if not found then raise exception 'El producto % ya no existe', v_ant; end if;
  end if;
  return public._productos_json();
end $$;

create or replace function public.admin_eliminar_producto(p_pass text, p_codigo text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_admin(p_pass);
  delete from public.productos where codigo = p_codigo;
  return public._productos_json();
end $$;

-- Excel: [{nombre, valor_unitario, codigo_barras}] -> si el nombre ya existe se actualiza; si no, se crea
create or replace function public.admin_importar_productos(p_pass text, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare it record; v_creados int := 0; v_act int := 0;
begin
  perform public._check_admin(p_pass);
  for it in select * from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) as x(nombre text, valor_unitario numeric, codigo_barras text)
  loop
    continue when trim(coalesce(it.nombre, '')) = '';
    update public.productos set valor_unitario = coalesce(it.valor_unitario, valor_unitario),
           codigo_barras = coalesce(nullif(trim(coalesce(it.codigo_barras, '')), ''), codigo_barras), updated_at = now()
    where nombre_norm = public.norm_txt(it.nombre);
    if found then v_act := v_act + 1;
    else
      insert into public.productos (codigo, nombre, valor_unitario, codigo_barras)
      values (public._producto_codigo_nuevo(), trim(it.nombre), coalesce(it.valor_unitario, 0), trim(coalesce(it.codigo_barras, '')));
      v_creados := v_creados + 1;
    end if;
  end loop;
  return jsonb_build_object('creados', v_creados, 'actualizados', v_act, 'productos', public._productos_json());
end $$;

-- Catálogo para la app del auxiliar (solo lectura)
create or replace function public.aux_productos(p_usuario text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_aux(p_usuario, p_pin);
  return public._productos_json();
end $$;

revoke all on function public._productos_json()        from public, anon, authenticated;
revoke all on function public._producto_codigo_nuevo() from public, anon, authenticated;

-- Historial del auxiliar: todas sus rutas (más recientes primero) con cuadre, facturas y devoluciones, sin fotos
create or replace function public.aux_historial(p_usuario text, p_pin text, p_limit int default 120) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a public.auxiliares;
begin
  a := public._check_aux(p_usuario, p_pin);
  return coalesce((
    select jsonb_agg(x.j order by x.ord desc nulls last, x.created desc)
    from (
      select r.fecha as ord, r.created_at as created, jsonb_build_object(
        'id', r.id, 'fecha', r.fecha, 'planilla', r.planilla, 'placa', r.placa, 'conductor', r.conductor, 'estado', r.estado,
        'cerrada_at', r.cerrada_at, 'actualizado_at', r.actualizado_at,
        'valor_total_planilla', r.valor_total_planilla, 'total_a_legalizar', r.total_a_legalizar,
        'total_efectivo', r.total_efectivo, 'cuadre', r.cuadre, 'efectivo_contado', r.efectivo_contado,
        'facturas', coalesce((
          select jsonb_agg(jsonb_build_object(
            'numero', f.numero_factura, 'cliente', f.cliente, 'estado', f.estado_entrega, 'confirmada', f.confirmada,
            'razon_social', f.razon_social, 'causal', f.causal, 'valor', f.valor_factura, 'valor_pagado', f.valor_pagado, 'forma_pago', f.forma_pago,
            'observaciones', f.observaciones, 'obsequio', f.obsequio, 'entregada_at', f.entregada_at,
            'tiene_comprobante', f.comprobante_pago is not null
          ) order by f.entregada_at nulls last, f.numero_factura)
          from public.facturas f where f.ruta_id = r.id), '[]'::jsonb),
        'devoluciones', coalesce((
          select jsonb_agg(jsonb_build_object(
            'tipo', d.tipo, 'fecha', d.fecha, 'cliente', d.cliente, 'factura', d.factura, 'asesor', d.asesor_comercial,
            'causal', d.causal, 'codigo_producto', d.codigo_producto, 'descripcion', d.descripcion,
            'cantidad', d.cantidad, 'valor', d.valor))
          from public.devoluciones d where d.ruta_id = r.id), '[]'::jsonb),
        'reenvios', coalesce((
          select jsonb_agg(jsonb_build_object('numero', z.numero_factura, 'valor', z.valor_total, 'fecha', z.fecha, 'detalle', (z.detalle - 'comprobante')))
          from public.reenvios z where z.ruta_id = r.id), '[]'::jsonb)
      ) as j
      from public.rutas r where r.auxiliar_id = a.id
      order by r.fecha desc nulls last, r.created_at desc
      limit greatest(coalesce(p_limit, 120), 1)
    ) x
  ), '[]'::jsonb);
end $$;

-- Comprobantes de transferencia de UNA ruta del propio auxiliar (facturas y fuera de picking),
-- para el PDF de transferencias del Historial. Van aparte porque las fotos pesan.
create or replace function public.aux_ruta_fotos(p_usuario text, p_pin text, p_ruta_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a public.auxiliares;
begin
  a := public._check_aux(p_usuario, p_pin);
  if not exists (select 1 from public.rutas r where r.id = p_ruta_id and r.auxiliar_id = a.id) then
    raise exception 'Ruta no encontrada';
  end if;
  return jsonb_build_object(
    'facturas', coalesce((
      select jsonb_agg(jsonb_build_object(
        'numero', f.numero_factura, 'cliente', f.cliente, 'razon_social', f.razon_social, 'vendedor', f.vendedor,
        'estado', f.estado_entrega, 'fecha', f.fecha, 'valor', f.valor_factura, 'valor_pagado', f.valor_pagado,
        'forma_pago', f.forma_pago, 'mixto_transferencia', f.mixto_transferencia, 'mixto_efectivo', f.mixto_efectivo,
        'observaciones', f.observaciones, 'comprobante', f.comprobante_pago) order by f.created_at, f.numero_factura)
      from public.facturas f where f.ruta_id = p_ruta_id and f.comprobante_pago is not null), '[]'::jsonb),
    'fuera', coalesce((
      select jsonb_agg(jsonb_build_object('numero', z.numero_factura, 'valor', z.valor_total, 'fecha', z.fecha, 'detalle', z.detalle))
      from public.reenvios z where z.ruta_id = p_ruta_id and z.detalle->>'tipo' = 'fuera_picking' and z.detalle->>'comprobante' is not null), '[]'::jsonb));
end $$;

-- =====================================================================
--  Permisos: solo las funciones públicas quedan abiertas a la llave anon
-- =====================================================================

-- =====================================================================
--  CHAT ENTRE AUXILIARES (v1.22)
--  Grupo de todos los auxiliares (para_id null) y chats privados (para_id = destinatario).
--  Texto, imágenes, documentos y notas de voz (el archivo va en "adjunto" como data URL).
--  Los mensajes se BORRAN a las 24 horas: en cada consulta/envío y, si pg_cron está
--  disponible, también con una tarea cada hora. El admin no tiene acceso.
-- =====================================================================
create table if not exists public.chat_mensajes (
  id            bigint generated always as identity primary key,
  creado_at     timestamptz not null default now(),
  de_id         uuid not null references public.auxiliares(id) on delete cascade,
  para_id       uuid references public.auxiliares(id) on delete cascade,  -- null = grupo
  tipo          text not null default 'texto',                            -- texto | imagen | documento | audio
  texto         text,
  adj_nombre    text,
  adj_mime      text,
  adj_tamano    int,
  adj_duracion  numeric,
  miniatura     text,   -- vista previa pequeña de las imágenes
  adjunto       text    -- archivo completo (data URL); se pide aparte con aux_chat_adjunto
);
alter table public.chat_mensajes enable row level security;
create index if not exists chat_mensajes_creado_idx on public.chat_mensajes (creado_at);
create index if not exists chat_mensajes_para_idx   on public.chat_mensajes (para_id);
create index if not exists chat_mensajes_de_idx     on public.chat_mensajes (de_id);

create or replace function public._chat_limpiar() returns void
language sql security definer set search_path = public as $$
  delete from public.chat_mensajes where creado_at < now() - interval '24 hours';
$$;
revoke all on function public._chat_limpiar() from public, anon, authenticated;

create or replace function public._chat_json(m public.chat_mensajes) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', m.id, 'creado_at', m.creado_at, 'de_id', m.de_id,
    'de_nombre', (select a.nombre from public.auxiliares a where a.id = m.de_id),
    'para_id', m.para_id, 'tipo', m.tipo, 'texto', m.texto,
    'adj_nombre', m.adj_nombre, 'adj_mime', m.adj_mime, 'adj_tamano', m.adj_tamano,
    'adj_duracion', m.adj_duracion, 'miniatura', m.miniatura);
$$;
revoke all on function public._chat_json(public.chat_mensajes) from public, anon, authenticated;

-- Auxiliares con los que se puede chatear (activos y con PIN), sin incluirme
create or replace function public.aux_chat_contactos(p_usuario text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare yo public.auxiliares;
begin
  yo := public._check_aux(p_usuario, p_pin);
  return jsonb_build_object(
    'yo', jsonb_build_object('id', yo.id, 'nombre', yo.nombre),
    'contactos', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'nombre', a.nombre) order by a.nombre)
      from public.auxiliares a
      where a.activo and a.pin_hash is not null and a.id <> yo.id), '[]'::jsonb));
end $$;

-- Mensajes nuevos (id > p_desde) de las últimas 24 h que me tocan: grupo, enviados a mí o por mí
create or replace function public.aux_chat_mensajes(p_usuario text, p_pin text, p_desde bigint default 0) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare yo public.auxiliares;
begin
  yo := public._check_aux(p_usuario, p_pin);
  perform public._chat_limpiar();
  return jsonb_build_object(
    'yo', jsonb_build_object('id', yo.id, 'nombre', yo.nombre),
    'mensajes', coalesce((
      select jsonb_agg(public._chat_json(c) order by c.id)
      from public.chat_mensajes c
      where c.id in (select m.id from public.chat_mensajes m
                     where m.id > coalesce(p_desde, 0)
                       and m.creado_at >= now() - interval '24 hours'
                       and (m.para_id is null or m.para_id = yo.id or m.de_id = yo.id)
                     order by m.id limit 500)), '[]'::jsonb));
end $$;

create or replace function public.aux_chat_enviar(
  p_usuario text, p_pin text, p_para uuid, p_tipo text, p_texto text,
  p_adj_nombre text default null, p_adj_mime text default null, p_adj_tamano int default null,
  p_adj_duracion numeric default null, p_adjunto text default null, p_miniatura text default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare yo public.auxiliares; m public.chat_mensajes;
begin
  yo := public._check_aux(p_usuario, p_pin);
  if coalesce(p_tipo, '') not in ('texto', 'imagen', 'documento', 'audio') then
    raise exception 'Tipo de mensaje no válido';
  end if;
  if p_tipo = 'texto' and coalesce(trim(p_texto), '') = '' then
    raise exception 'El mensaje está vacío';
  end if;
  if p_tipo <> 'texto' and coalesce(p_adjunto, '') = '' then
    raise exception 'Falta el archivo adjunto';
  end if;
  if length(coalesce(p_adjunto, '')) > 9000000 then
    raise exception 'El archivo es muy grande (máximo 6 MB)';
  end if;
  if length(coalesce(p_texto, '')) > 4000 then
    raise exception 'El mensaje es muy largo';
  end if;
  if p_para is not null and not exists (select 1 from public.auxiliares a where a.id = p_para and a.activo) then
    raise exception 'El destinatario no existe o está inactivo';
  end if;
  perform public._chat_limpiar();
  insert into public.chat_mensajes (de_id, para_id, tipo, texto, adj_nombre, adj_mime, adj_tamano, adj_duracion, adjunto, miniatura)
  values (yo.id, p_para, p_tipo, nullif(trim(coalesce(p_texto, '')), ''), p_adj_nombre, p_adj_mime, p_adj_tamano,
          p_adj_duracion, p_adjunto, p_miniatura)
  returning * into m;
  return public._chat_json(m);
end $$;

-- Archivo completo de un mensaje (solo si el mensaje me toca)
create or replace function public.aux_chat_adjunto(p_usuario text, p_pin text, p_id bigint) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare yo public.auxiliares; r text;
begin
  yo := public._check_aux(p_usuario, p_pin);
  select m.adjunto into r from public.chat_mensajes m
  where m.id = p_id and m.creado_at >= now() - interval '24 hours'
    and (m.para_id is null or m.para_id = yo.id or m.de_id = yo.id);
  if r is null then raise exception 'El archivo ya no está disponible (los mensajes se borran a las 24 horas)'; end if;
  return r;
end $$;

-- Borrado automático cada hora con pg_cron (si el proyecto lo permite; si no, basta el borrado en cada consulta)
do $cron$
begin
  begin
    execute 'create extension if not exists pg_cron';
  exception when others then
    raise notice 'pg_cron no disponible: %', sqlerrm;
  end;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      execute $q$select cron.schedule('chat_borrar_24h', '17 * * * *', $c$delete from public.chat_mensajes where creado_at < now() - interval '24 hours'$c$)$q$;
    exception when others then
      raise notice 'No se pudo programar el borrado del chat: %', sqlerrm;
    end;
  end if;
end
$cron$;

-- =====================================================================
--  FACTURAS DE REENVÍO (pestaña del auxiliar): las de todos los auxiliares, para que otro las tome
-- =====================================================================
-- reenvio_at = cuándo quedó en estado Reenvío. A los 4 días sale del listado (la factura no se borra).
create or replace function public._factura_reenvio_at() returns trigger
language plpgsql as $$
begin
  new.reenvio_at := case when new.estado_entrega = 'Reenvío' then coalesce(new.reenvio_at, now()) end;
  return new;
end $$;
-- facturas que ya estaban en Reenvío antes de esta versión (va antes de crear el disparador)
update public.facturas f set reenvio_at = coalesce(f.entregada_at, r.fecha::timestamptz, f.created_at)
from public.rutas r where r.id = f.ruta_id and f.estado_entrega = 'Reenvío' and f.reenvio_at is null;
drop trigger if exists facturas_reenvio_at on public.facturas;
create trigger facturas_reenvio_at before insert or update on public.facturas
  for each row execute function public._factura_reenvio_at();

-- Disponible = en Reenvío hace 4 días o menos y sin una copia más nueva en otra ruta
-- (porque otro auxiliar la tomó o porque el administrador la volvió a cargar)
create or replace function public._reenvio_disponible(f public.facturas) returns boolean
language sql stable set search_path = public as $$
  select f.estado_entrega = 'Reenvío' and f.reenvio_at >= now() - interval '4 days'
    and not exists (select 1 from public.facturas n
                    where n.numero_factura = f.numero_factura and n.ruta_id <> f.ruta_id and n.created_at > f.created_at)
$$;

create or replace function public.aux_reenvios_disponibles(p_usuario text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a public.auxiliares;
begin
  a := public._check_aux(p_usuario, p_pin);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'ruta_id', f.ruta_id, 'numero', f.numero_factura, 'fecha', r.fecha, 'planilla', r.planilla, 'placa', r.placa,
      'auxiliar', coalesce(x.nombre, r.conductor), 'mia', r.auxiliar_id is not distinct from a.id,
      'cliente', f.cliente, 'razon_social', f.razon_social, 'sucursal', f.sucursal_despacho, 'vendedor', f.vendedor,
      'direccion', f.direccion, 'barrio', f.barrio, 'ciudad', f.ciudad, 'telefono', f.telefono,
      'cantidad_inv', f.cantidad_inv, 'valor', coalesce(nullif(f.valor_factura, 0), f.valor_neto, 0),
      'observaciones', f.observaciones, 'obsequio', f.obsequio, 'obsequio_detalle', f.obsequio_detalle,
      'lat', coalesce(g.lat, f.lat), 'lng', coalesce(g.lng, f.lng),
      'reenvio_at', f.reenvio_at, 'vence_at', f.reenvio_at + interval '4 days'
    ) order by f.reenvio_at desc, f.numero_factura)
    from public.facturas f
    join public.rutas r on r.id = f.ruta_id
    left join public.auxiliares x on x.id = r.auxiliar_id
    left join public.clientes_gps g on g.nombre_norm = public.norm_txt(f.cliente)
    where f.estado_entrega = 'Reenvío' and public._reenvio_disponible(f)
  ), '[]'::jsonb);
end $$;

-- Facturas que el administrador quitó de una ruta. Sirve de historial y evita que el celular del auxiliar,
-- que todavía tiene su copia, las vuelva a crear al sincronizar.
create table if not exists public.facturas_quitadas (
  id              uuid primary key default gen_random_uuid(),
  ruta_id         uuid not null references public.rutas(id) on delete cascade,
  numero_factura  text not null,
  quitada_at      timestamptz not null default now(),
  motivo          text,                 -- 'eliminada' | 'reasignada'
  datos           jsonb not null,       -- la factura como estaba (sin firma ni fotos)
  unique (ruta_id, numero_factura)
);
create index if not exists facturas_quitadas_numero_idx on public.facturas_quitadas (numero_factura);
alter table public.facturas_quitadas enable row level security;

-- Si el auxiliar ya la había ENTREGADO (sin internet) cuando el admin la quitó, vale la entrega y se acepta.
create or replace function public._factura_quitada() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.facturas_quitadas where ruta_id = new.ruta_id and numero_factura = new.numero_factura) then
    if not coalesce(new.confirmada, false) or new.estado_entrega = 'Reenvío' then return null; end if;
    delete from public.facturas_quitadas where ruta_id = new.ruta_id and numero_factura = new.numero_factura;
  end if;
  return new;
end $$;
drop trigger if exists facturas_a_quitada on public.facturas;
create trigger facturas_a_quitada before insert on public.facturas
  for each row execute function public._factura_quitada();

-- quién la anexó a la ruta: 'auxiliar' | 'admin' | null = venía en el archivo
alter table public.facturas add column if not exists anexada_por text;
update public.facturas set anexada_por = 'auxiliar' where anexada_por is null and observaciones like 'REENVÍO de %(planilla %';

-- Crea en la ruta d una copia pendiente de la factura f (solo los datos de la factura, sin pagos ni entrega)
create or replace function public._anexar_reenvio(f public.facturas, d public.rutas, p_por text) returns public.facturas
language plpgsql security definer set search_path = public, extensions as $$
declare v_nota text; n public.facturas;
begin
  if f.estado_entrega = 'Reenvío' then
    select 'REENVÍO de ' || coalesce(x.nombre, r.conductor, '-') || ' (planilla ' || coalesce(nullif(r.planilla, ''), '-')
           || coalesce(', ' || to_char(r.fecha, 'DD/MM/YYYY'), '') || ')'
           || coalesce('. ' || nullif(trim(f.observaciones), ''), '')
    into v_nota
    from public.rutas r left join public.auxiliares x on x.id = r.auxiliar_id where r.id = f.ruta_id;
  else
    v_nota := f.observaciones;  -- pendiente que se reasigna: ya trae su nota
  end if;

  delete from public.facturas_quitadas where ruta_id = d.id and numero_factura = f.numero_factura;
  insert into public.facturas (ruta_id, created_at, numero_factura, fecha, planilla, sucursal_despacho, cliente, vendedor,
    direccion, barrio, ciudad, telefono, razon_social, cantidad_inv, valor_neto, productos, valor_factura, observaciones, obsequio, obsequio_detalle, anexada_por)
  values (d.id, clock_timestamp(), f.numero_factura, d.fecha, d.planilla, f.sucursal_despacho, f.cliente, f.vendedor,
    f.direccion, f.barrio, f.ciudad, f.telefono, f.razon_social, f.cantidad_inv, f.valor_neto, f.productos,
    coalesce(nullif(f.valor_factura, 0), f.valor_neto, 0), v_nota, f.obsequio, f.obsequio_detalle, p_por)
  returning * into n;
  return n;
end $$;
revoke all on function public._anexar_reenvio(public.facturas, public.rutas, text) from public, anon, authenticated;

-- El auxiliar toma una factura de reenvío: se crea en su ruta como pendiente, solo con los datos de la factura.
-- La original sigue en la ruta de quien la dejó en Reenvío (su cuadre no cambia).
create or replace function public.aux_tomar_reenvio(p_usuario text, p_pin text, p_ruta_origen uuid, p_numero text, p_ruta_destino uuid)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a public.auxiliares; d public.rutas; f public.facturas;
begin
  a := public._check_aux(p_usuario, p_pin);
  select * into d from public.rutas where id = p_ruta_destino and auxiliar_id = a.id;
  if d.id is null then raise exception 'No tienes una ruta asignada para anexar la factura'; end if;
  if d.estado = 'cerrada' then raise exception 'Tu ruta está terminada. Reábrela para poder anexar facturas'; end if;

  -- si dos auxiliares la toman al mismo tiempo, el segundo espera aquí y luego ve que ya no está disponible
  perform pg_advisory_xact_lock(hashtext('reenvio:' || p_numero));
  if exists (select 1 from public.facturas where ruta_id = d.id and numero_factura = p_numero) then
    raise exception 'La factura % ya está en tu ruta', p_numero;
  end if;
  select * into f from public.facturas where ruta_id = p_ruta_origen and numero_factura = p_numero;
  if f.id is null or not public._reenvio_disponible(f) then
    raise exception 'La factura % ya no está disponible: otro auxiliar la tomó o salió del listado', p_numero;
  end if;

  f := public._anexar_reenvio(f, d, 'auxiliar');

  -- mismo formato de las facturas de aux_rutas
  return (select jsonb_build_object(
    'numero', f.numero_factura, 'fecha', f.fecha, 'planilla', f.planilla, 'sucursal', f.sucursal_despacho,
    'cliente', f.cliente, 'vendedor', f.vendedor, 'direccion', f.direccion, 'barrio', f.barrio, 'ciudad', f.ciudad,
    'telefono', f.telefono, 'ref_lat', g.lat, 'ref_lng', g.lng, 'razon_social', f.razon_social,
    'cantidad_inv', f.cantidad_inv, 'valor_neto', f.valor_neto, 'productos', f.productos, 'valor_factura', f.valor_factura,
    'estado_entrega', f.estado_entrega, 'confirmada', f.confirmada, 'observaciones', f.observaciones,
    'obsequio', f.obsequio, 'obsequio_detalle', f.obsequio_detalle)
  from (select 1) u left join public.clientes_gps g on g.nombre_norm = public.norm_txt(f.cliente));
end $$;

-- =====================================================================
--  ADMIN: módulo Reenvíos (v1.30)
-- =====================================================================
-- Una fila por factura que haya quedado en Reenvío en alguna ruta del rango. "ultima" = su aparición más reciente:
--   disponible = sigue en Reenvío · tomada = pendiente en la ruta de alguien · resuelta = ya se confirmó con otro estado
create or replace function public.admin_reenvios(p_pass text, p_desde date, p_hasta date) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_admin(p_pass);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'numero', u.numero_factura, 'ruta_id', u.ruta_id, 'cliente', u.cliente, 'razon_social', u.razon_social, 'vendedor', u.vendedor,
      'valor', coalesce(nullif(u.valor_factura, 0), u.valor_neto, 0), 'causal', u.causal, 'observaciones', u.observaciones,
      'estado', u.estado_entrega, 'confirmada', u.confirmada, 'anexada_por', u.anexada_por,
      'situacion', case when u.estado_entrega = 'Reenvío' then 'disponible' when u.confirmada then 'resuelta' else 'tomada' end,
      'visible_auxiliares', public._reenvio_disponible(u),
      'auxiliar', coalesce(a.nombre, r.conductor), 'fecha', r.fecha, 'planilla', r.planilla, 'placa', r.placa, 'ruta_estado', r.estado,
      'salidas', h.n + q.n, 'primer_reenvio_at', least(h.primero, q.primero),
      'ultimo_cambio_at', case when u.estado_entrega = 'Reenvío' then u.reenvio_at when u.confirmada then u.entregada_at else u.created_at end,
      'resuelta_at', case when u.confirmada and u.estado_entrega <> 'Reenvío' then coalesce(u.entregada_at, r.actualizado_at) end,
      'auxiliares', h.nombres
    ) order by least(h.primero, q.primero) desc nulls last, u.numero_factura)
    from (select distinct f.numero_factura as num from public.facturas f join public.rutas r0 on r0.id = f.ruta_id
          where f.estado_entrega = 'Reenvío' and (p_desde is null or r0.fecha >= p_desde) and (p_hasta is null or r0.fecha <= p_hasta)) k
    cross join lateral (select f.ruta_id as rid from public.facturas f where f.numero_factura = k.num order by f.created_at desc limit 1) ul
    join public.facturas u on u.ruta_id = ul.rid and u.numero_factura = k.num
    join public.rutas r on r.id = u.ruta_id
    left join public.auxiliares a on a.id = r.auxiliar_id
    cross join lateral (select count(*) as n, min(f.reenvio_at) as primero, jsonb_agg(distinct coalesce(x.nombre, rr.conductor, '-')) as nombres
                        from public.facturas f join public.rutas rr on rr.id = f.ruta_id left join public.auxiliares x on x.id = rr.auxiliar_id
                        where f.numero_factura = k.num) h
    -- las que el admin quitó también cuentan como salida si alcanzaron a quedar en Reenvío
    cross join lateral (select count(*) as n, min((z.datos->>'reenvio_at')::timestamptz) as primero from public.facturas_quitadas z
                        where z.numero_factura = k.num and z.datos->>'estado_entrega' = 'Reenvío') q
  ), '[]'::jsonb);
end $$;

-- Todas las rutas por las que ha pasado una factura (más reciente primero), incluidas las que el admin quitó
create or replace function public.admin_reenvio_historial(p_pass text, p_numero text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_admin(p_pass);
  return coalesce((
    select jsonb_agg(t.j order by t.ord desc) from (
      select f.created_at as ord, jsonb_build_object(
        'ruta_id', r.id, 'fecha', r.fecha, 'planilla', r.planilla, 'placa', r.placa, 'ruta_estado', r.estado,
        'auxiliar', coalesce(a.nombre, r.conductor), 'estado', f.estado_entrega, 'confirmada', f.confirmada,
        'asignada_at', f.created_at, 'reenvio_at', f.reenvio_at, 'entregada_at', f.entregada_at,
        'causal', f.causal, 'observaciones', f.observaciones, 'anexada_por', f.anexada_por, 'quitada_at', null, 'motivo', null) as j
      from public.facturas f join public.rutas r on r.id = f.ruta_id left join public.auxiliares a on a.id = r.auxiliar_id
      where f.numero_factura = p_numero
      union all
      select (q.datos->>'created_at')::timestamptz, jsonb_build_object(
        'ruta_id', r.id, 'fecha', r.fecha, 'planilla', r.planilla, 'placa', r.placa, 'ruta_estado', r.estado,
        'auxiliar', coalesce(a.nombre, r.conductor), 'estado', q.datos->>'estado_entrega', 'confirmada', (q.datos->>'confirmada')::boolean,
        'asignada_at', q.datos->>'created_at', 'reenvio_at', q.datos->>'reenvio_at', 'entregada_at', q.datos->>'entregada_at',
        'causal', q.datos->>'causal', 'observaciones', q.datos->>'observaciones', 'anexada_por', q.datos->>'anexada_por',
        'quitada_at', q.quitada_at, 'motivo', q.motivo)
      from public.facturas_quitadas q join public.rutas r on r.id = q.ruta_id left join public.auxiliares a on a.id = r.auxiliar_id
      where q.numero_factura = p_numero
    ) t
  ), '[]'::jsonb);
end $$;

-- Rutas a las que se puede anexar: sin terminar y que la app del auxiliar esté usando
-- (una planilla vieja sin terminar, anterior a la última terminada, no se le abre sola al auxiliar)
create or replace function public.admin_rutas_abiertas(p_pass text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_rutas jsonb;
begin
  perform public._check_admin(p_pass);
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'fecha', r.fecha, 'planilla', r.planilla, 'placa', r.placa,
           'auxiliar_id', a.id, 'auxiliar', a.nombre,
           'facturas', (select count(*) from public.facturas f where f.ruta_id = r.id)) order by r.fecha desc nulls last, a.nombre), '[]'::jsonb)
  into v_rutas
  from public.rutas r join public.auxiliares a on a.id = r.auxiliar_id and a.activo
  where r.estado <> 'cerrada'
    and not exists (select 1 from public.rutas c where c.auxiliar_id = r.auxiliar_id and c.estado = 'cerrada' and c.fecha > r.fecha);
  return jsonb_build_object('rutas', v_rutas, 'sin_ruta', coalesce((
    select jsonb_agg(a.nombre order by a.nombre) from public.auxiliares a
    where a.activo and not exists (select 1 from jsonb_array_elements(v_rutas) v where v->>'auxiliar_id' = a.id::text)), '[]'::jsonb));
end $$;

-- Quita una factura de una ruta dejando constancia, y ajusta el cuadre guardado si estaba como Reenvío
create or replace function public._quitar_factura(f public.facturas, p_motivo text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare b jsonb; v_lista jsonb; v_valor numeric := coalesce(f.valor_factura, 0); v_en_cuadre boolean;
begin
  if f.confirmada and f.estado_entrega <> 'Reenvío' then
    raise exception 'La factura % ya fue gestionada (%) en esa ruta: no se puede quitar porque cambiaría el cuadre', f.numero_factura, f.estado_entrega;
  end if;
  insert into public.facturas_quitadas (ruta_id, numero_factura, motivo, datos)
  values (f.ruta_id, f.numero_factura, p_motivo, to_jsonb(f) - 'firma_digital' - 'comprobante_pago')
  on conflict (ruta_id, numero_factura) do update set motivo = excluded.motivo, datos = excluded.datos, quitada_at = now();
  delete from public.facturas where id = f.id;

  select r.cuadre->'Reenvío' into b from public.rutas r where r.id = f.ruta_id;
  if b is null then return; end if; -- la ruta aún no se ha trabajado: no hay cuadre que ajustar
  v_lista := case when jsonb_typeof(b->'facturas') = 'array' then b->'facturas' else '[]'::jsonb end;
  v_en_cuadre := exists (select 1 from jsonb_array_elements(v_lista) x where x->>'numero' = f.numero_factura);
  update public.rutas r set
    valor_total_planilla = greatest(0, coalesce(r.valor_total_planilla, 0) - v_valor),
    total_a_legalizar = case when v_en_cuadre then greatest(0, coalesce(r.total_a_legalizar, 0) - v_valor) else r.total_a_legalizar end,
    cuadre = case when v_en_cuadre then jsonb_set(r.cuadre, '{Reenvío}', jsonb_build_object(
      'count', greatest(0, coalesce((b->>'count')::int, 0) - 1), 'valor', greatest(0, coalesce((b->>'valor')::numeric, 0) - v_valor),
      'facturas', coalesce((select jsonb_agg(x) from jsonb_array_elements(v_lista) x where x->>'numero' <> f.numero_factura), '[]'::jsonb)))
      else r.cuadre end
  where r.id = f.ruta_id;
end $$;
revoke all on function public._quitar_factura(public.facturas, text) from public, anon, authenticated;

create or replace function public.admin_quitar_factura(p_pass text, p_ruta_id uuid, p_numero text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare f public.facturas;
begin
  perform public._check_admin(p_pass);
  perform pg_advisory_xact_lock(hashtext('reenvio:' || p_numero));
  select * into f from public.facturas where ruta_id = p_ruta_id and numero_factura = p_numero for update;
  if f.id is null then raise exception 'La factura % ya no está en esa ruta', p_numero; end if;
  perform public._quitar_factura(f, 'eliminada');
  return true;
end $$;

-- Anexa la factura a la ruta de un auxiliar. En Reenvío: la original se queda en su ruta (como cuando la toma un auxiliar).
-- Si ya la tenía pendiente otro auxiliar: solo con p_reasignar se le quita y pasa a la ruta nueva.
create or replace function public.admin_asignar_reenvio(p_pass text, p_numero text, p_ruta_destino uuid, p_reasignar boolean default false)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare d public.rutas; f public.facturas; v_quien text;
begin
  perform public._check_admin(p_pass);
  perform pg_advisory_xact_lock(hashtext('reenvio:' || p_numero));
  select * into d from public.rutas where id = p_ruta_destino;
  if d.id is null then raise exception 'La ruta elegida ya no existe'; end if;
  if d.estado = 'cerrada' then raise exception 'La ruta elegida ya está terminada'; end if;
  if exists (select 1 from public.facturas where ruta_id = d.id and numero_factura = p_numero) then
    raise exception 'La factura % ya está en esa ruta', p_numero;
  end if;
  select * into f from public.facturas where numero_factura = p_numero order by created_at desc limit 1 for update;
  if f.id is null then raise exception 'La factura % ya no existe', p_numero; end if;
  if f.estado_entrega <> 'Reenvío' then
    if f.confirmada then raise exception 'La factura % ya fue gestionada (%)', p_numero, f.estado_entrega; end if;
    if not coalesce(p_reasignar, false) then
      select coalesce(a.nombre, r.conductor, '-') into v_quien from public.rutas r left join public.auxiliares a on a.id = r.auxiliar_id where r.id = f.ruta_id;
      raise exception 'La factura % ya la tiene % en su ruta', p_numero, v_quien;
    end if;
    perform public._quitar_factura(f, 'reasignada');
  end if;
  f := public._anexar_reenvio(f, d, 'admin');
  return jsonb_build_object('ok', true, 'numero', f.numero_factura, 'ruta_id', f.ruta_id);
end $$;

-- =====================================================================
--  VENDEDORES (v1.30): enlace /vendedores/, SOLO LECTURA de sus propias facturas
-- =====================================================================
create table if not exists public.vendedores (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  nombre          text not null,
  nombre_norm     text generated always as (public.norm_txt(nombre)) stored,
  usuario         text not null,
  pin_hash        text,            -- null = sin PIN: no puede entrar
  activo          boolean not null default true,
  ultimo_ingreso  timestamptz
);
create unique index if not exists vendedores_usuario_uq on public.vendedores (lower(usuario));
create unique index if not exists vendedores_nombre_uq  on public.vendedores (nombre_norm);
create index if not exists facturas_vendedor_idx on public.facturas (public.norm_txt(vendedor));
alter table public.vendedores enable row level security;

-- Un vendedor por cada "Nombre vendedor" de las facturas. Usuario corto: apellido + inicial del nombre (gomezj)
create or replace function public._autocrear_vendedores() returns void
language plpgsql security definer set search_path = public, extensions as $$
declare c record; w text[]; base text; u text; n int;
begin
  for c in
    select distinct on (public.norm_txt(f.vendedor)) public.norm_txt(f.vendedor) as nombre from public.facturas f
    where public.norm_txt(f.vendedor) ~ '[A-Z].*[A-Z].*[A-Z]'
      and not exists (select 1 from public.vendedores v where v.nombre_norm = public.norm_txt(f.vendedor))
  loop
    w := string_to_array(c.nombre, ' ');
    base := lower(regexp_replace(w[1], '[^A-Za-z0-9]', '', 'g') || left(regexp_replace(coalesce(w[3], w[2], ''), '[^A-Za-z0-9]', '', 'g'), 1));
    if length(base) < 3 then base := base || 'ven'; end if;
    u := base; n := 1;
    while exists (select 1 from public.vendedores where lower(usuario) = u) loop n := n + 1; u := base || n; end loop;
    insert into public.vendedores (nombre, usuario) values (c.nombre, u) on conflict do nothing;
  end loop;
end $$;
revoke all on function public._autocrear_vendedores() from public, anon, authenticated;
select public._autocrear_vendedores();

create or replace function public._check_vendedor(p_usuario text, p_pin text) returns public.vendedores
language plpgsql security definer set search_path = public, extensions as $$
declare v public.vendedores;
begin
  select * into v from public.vendedores where lower(usuario) = lower(trim(coalesce(p_usuario, ''))) and activo;
  if v.id is null or v.pin_hash is null or v.pin_hash <> crypt(coalesce(p_pin, ''), v.pin_hash) then
    raise exception 'Usuario o PIN incorrecto. Si aún no tienes PIN, pídelo al administrador.' using errcode = '28000';
  end if;
  return v;
end $$;
revoke all on function public._check_vendedor(text, text) from public, anon, authenticated;

create or replace function public.admin_listar_vendedores(p_pass text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_admin(p_pass);
  perform public._autocrear_vendedores();
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', v.id, 'nombre', v.nombre, 'usuario', v.usuario, 'activo', v.activo,
      'tiene_pin', v.pin_hash is not null, 'ultimo_ingreso', v.ultimo_ingreso,
      'facturas', (select count(*) from public.facturas f where public.norm_txt(f.vendedor) = v.nombre_norm)) order by v.nombre)
    from public.vendedores v), '[]'::jsonb);
end $$;

-- p_pin vacío = no cambiar el PIN
create or replace function public.admin_guardar_vendedor(p_pass text, p_id uuid, p_usuario text, p_pin text, p_activo boolean) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._check_admin(p_pass);
  if trim(coalesce(p_usuario, '')) !~ '^[A-Za-z0-9._-]{3,20}$' then
    raise exception 'El usuario debe tener de 3 a 20 letras o números, sin espacios';
  end if;
  if coalesce(p_pin, '') <> '' and p_pin !~ '^\d{4}$' then raise exception 'El PIN debe tener exactamente 4 dígitos'; end if;
  update public.vendedores set usuario = lower(trim(p_usuario)), activo = coalesce(p_activo, activo),
    pin_hash = case when coalesce(p_pin, '') <> '' then crypt(p_pin, gen_salt('bf')) else pin_hash end
  where id = p_id;
  if not found then raise exception 'Vendedor no encontrado'; end if;
  return true;
exception when unique_violation then
  raise exception 'Ya existe un vendedor con ese usuario';
end $$;

-- PIN al azar para los vendedores activos que no tienen. Se devuelven una sola vez (en la base queda solo el hash)
create or replace function public.admin_generar_pines_vendedores(p_pass text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v record; v_pin text; res jsonb := '[]'::jsonb;
begin
  perform public._check_admin(p_pass);
  for v in select id, nombre, usuario from public.vendedores where activo and pin_hash is null order by nombre for update loop
    v_pin := lpad((('x' || encode(gen_random_bytes(4), 'hex'))::bit(32)::bigint % 10000)::text, 4, '0');
    update public.vendedores set pin_hash = crypt(v_pin, gen_salt('bf')) where id = v.id;
    res := res || jsonb_build_object('nombre', v.nombre, 'usuario', v.usuario, 'pin', v_pin);
  end loop;
  return res;
end $$;

create or replace function public.vend_login(p_usuario text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v public.vendedores;
begin
  v := public._check_vendedor(p_usuario, p_pin);
  update public.vendedores set ultimo_ingreso = now() where id = v.id;
  return jsonb_build_object('nombre', v.nombre, 'usuario', v.usuario);
end $$;

-- Facturas del vendedor agrupadas por ruta (máximo 1500, las más recientes)
create or replace function public.vend_rutas(p_usuario text, p_pin text, p_desde date, p_hasta date, p_buscar text default '') returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v public.vendedores; v_q text := public.norm_txt(p_buscar); res jsonb;
begin
  v := public._check_vendedor(p_usuario, p_pin);
  with x as (
    select f.*, r.fecha as r_fecha, r.created_at as r_created, count(*) over() as total
    from public.facturas f join public.rutas r on r.id = f.ruta_id
    where public.norm_txt(f.vendedor) = v.nombre_norm
      and (p_desde is null or r.fecha >= p_desde) and (p_hasta is null or r.fecha <= p_hasta)
      and (v_q = '' or strpos(public.norm_txt(f.numero_factura), v_q) > 0 or strpos(public.norm_txt(f.cliente), v_q) > 0
           or strpos(public.norm_txt(f.razon_social), v_q) > 0)
    order by r.fecha desc nulls last, r.created_at desc, f.numero_factura limit 1500
  ), g as (
    select x.ruta_id, max(x.r_fecha) as fecha, max(x.r_created) as creada, jsonb_agg(jsonb_build_object(
      'numero', x.numero_factura, 'cliente', x.cliente, 'razon_social', x.razon_social,
      'estado', case when x.confirmada then x.estado_entrega else 'Pendiente' end,
      'valor', coalesce(nullif(x.valor_factura, 0), x.valor_neto, 0), 'entregada_at', x.entregada_at) order by x.numero_factura) as facturas
    from x group by x.ruta_id
  )
  select jsonb_build_object('total', coalesce((select max(total) from x), 0), 'rutas', coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'fecha', r.fecha, 'planilla', r.planilla, 'placa', r.placa, 'estado', r.estado,
    'entregador', coalesce(a.nombre, r.conductor), 'facturas', g.facturas) order by g.fecha desc nulls last, g.creada desc), '[]'::jsonb))
  into res
  from g join public.rutas r on r.id = g.ruta_id left join public.auxiliares a on a.id = r.auxiliar_id;
  return res;
end $$;

-- Detalle de una factura propia (sin firma ni fotos de comprobante)
create or replace function public.vend_factura(p_usuario text, p_pin text, p_ruta_id uuid, p_numero text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v public.vendedores; res jsonb;
begin
  v := public._check_vendedor(p_usuario, p_pin);
  select jsonb_build_object(
    'numero', f.numero_factura, 'fecha', r.fecha, 'planilla', r.planilla, 'placa', r.placa, 'ruta_estado', r.estado,
    'entregador', coalesce(a.nombre, r.conductor), 'cliente', f.cliente, 'razon_social', f.razon_social, 'sucursal', f.sucursal_despacho,
    'vendedor', f.vendedor, 'direccion', f.direccion, 'barrio', f.barrio, 'ciudad', f.ciudad, 'telefono', f.telefono,
    'cantidad_inv', f.cantidad_inv, 'valor_neto', f.valor_neto, 'productos', coalesce(f.productos, '[]'::jsonb),
    'valor', coalesce(nullif(f.valor_factura, 0), f.valor_neto, 0), 'descuentos', f.descuentos,
    'retencion', f.retencion, 'saldo_favor', f.saldo_favor, 'valor_devuelto', f.valor_devuelto, 'valor_pagado', f.valor_pagado,
    'forma_pago', f.forma_pago, 'mixto_transferencia', f.mixto_transferencia, 'mixto_efectivo', f.mixto_efectivo,
    'estado', case when f.confirmada then f.estado_entrega else 'Pendiente' end, 'confirmada', f.confirmada, 'causal', f.causal,
    'observaciones', f.observaciones, 'obsequio', f.obsequio, 'obsequio_detalle', f.obsequio_detalle, 'entregada_at', f.entregada_at,
    'devoluciones', coalesce((select jsonb_agg(jsonb_build_object('producto', d.descripcion, 'cantidad', d.cantidad, 'valor', d.valor, 'causal', d.causal))
                              from public.devoluciones d where d.ruta_id = f.ruta_id and d.factura = f.numero_factura), '[]'::jsonb))
  into res
  from public.facturas f join public.rutas r on r.id = f.ruta_id left join public.auxiliares a on a.id = r.auxiliar_id
  where f.ruta_id = p_ruta_id and f.numero_factura = p_numero and public.norm_txt(f.vendedor) = v.nombre_norm;
  if res is null then raise exception 'Factura no encontrada'; end if;
  return res;
end $$;

grant execute on function
  public.admin_reenvios(text, date, date),
  public.admin_reenvio_historial(text, text),
  public.admin_rutas_abiertas(text),
  public.admin_quitar_factura(text, uuid, text),
  public.admin_asignar_reenvio(text, text, uuid, boolean),
  public.admin_listar_vendedores(text),
  public.admin_guardar_vendedor(text, uuid, text, text, boolean),
  public.admin_generar_pines_vendedores(text),
  public.vend_login(text, text),
  public.vend_rutas(text, text, date, date, text),
  public.vend_factura(text, text, uuid, text),
  public.admin_login(text),
  public.admin_cambiar_pass(text, text),
  public.admin_listar_auxiliares(text),
  public.admin_guardar_auxiliar(text, uuid, text, text, text, text, boolean),
  public.admin_importar_auxiliares(text, jsonb),
  public.admin_eliminar_auxiliar(text, uuid),
  public.admin_cargar_rutas(text, jsonb),
  public.admin_revisar_productos(text, jsonb),
  public.admin_eliminar_ruta(text, uuid),
  public.admin_dataset(text, date, date),
  public.admin_get_ajustes(text),
  public.admin_set_ajustes(text, jsonb),
  public.admin_facturas(text, date, date, text, text, text, text, text, int, int),
  public.admin_factura_detalle(text, uuid, text),
  public.aux_login(text, text),
  public.aux_rutas(text, text),
  public.aux_historial(text, text, int),
  public.aux_ruta_fotos(text, text, uuid),
  public.aux_guardar_ruta(text, text, jsonb, boolean),
  public.aux_reenvios_disponibles(text, text),
  public.aux_tomar_reenvio(text, text, uuid, text, uuid),
  public.aux_ubicacion(text, text, text, text, double precision, double precision, numeric, numeric),
  public.admin_ubicaciones(text, int),
  public.admin_auxiliar_detalle(text, uuid),
  public.admin_ruta_fotos(text, uuid),
  public.admin_clientes_gps(text),
  public.aux_clientes_gps(text, text),
  public.aux_guardar_gps_cliente(text, text, text, double precision, double precision, text),
  public.admin_productos(text),
  public.admin_guardar_producto(text, text, text, text, numeric, text),
  public.admin_eliminar_producto(text, text),
  public.admin_importar_productos(text, jsonb),
  public.aux_productos(text, text),
  public.aux_chat_contactos(text, text),
  public.aux_chat_mensajes(text, text, bigint),
  public.aux_chat_enviar(text, text, uuid, text, text, text, text, int, numeric, text, text),
  public.aux_chat_adjunto(text, text, bigint)
to anon, authenticated;

-- Refresca la caché de esquema de la API para que las funciones nuevas se vean de inmediato
notify pgrst, 'reload schema';
