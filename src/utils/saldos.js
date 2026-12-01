import { BARRAS, campoBarra } from "./barras";

// Saldo de inventario por EVENTO (no solo "lo que hay hoy").
// El inventario real se mueve con cada venta, compra, distribución y baja. Aquí se
// reconstruye cuánto había en cualquier momento "rebobinando" desde lo que hay ahora:
//   saldo en el momento T = existencia actual − (todo lo que entró después de T) + (todo lo que salió después de T)
// Así: apertura del evento = saldo cuando abrió la caja; saldo final = saldo cuando terminó el evento.
// Si el evento anterior terminó con 2, el siguiente abre con 2 (más lo que se haya repuesto entre medio).

export const CAMPOS_TODOS = ["stock", ...BARRAS.map((b) => b.campo)];

const ms = (f) => new Date(f).getTime() || 0;

// Todos los cambios de stock con su hora: { t, campo, delta, tipo, par }
//   tipo: "venta" | "entrada" | "salida"; par: la otra ubicación si es un traslado interno.
export function construirFlujos({ ventas = [], movimientosBarra = [], comprasInventario = [] }) {
  const porProducto = {};
  const poner = (productoId, f) => {
    if (!productoId) return;
    (porProducto[productoId] ||= []).push(f);
  };

  ventas.forEach((v) => {
    if (v.anulada) return;
    const campo = campoBarra(v.barra);
    const consumos = Array.isArray(v.consumo) && v.consumo.length > 0 ? v.consumo : [{ productoId: v.productoId, cantidad: v.cantidad }];
    consumos.forEach((c) => poner(c.productoId, { t: ms(v.fecha), campo, delta: -Number(c.cantidad || 0), tipo: "venta" }));
  });

  movimientosBarra.forEach((m) => {
    const t = ms(m.fecha);
    const cant = Number(m.cantidad || 0);
    const origen = campoBarra(m.barra);
    if (m.tipo === "ingreso") {
      // Del almacén general a la barra.
      poner(m.productoId, { t, campo: "stock", delta: -cant, tipo: "salida", par: origen });
      poner(m.productoId, { t, campo: origen, delta: cant, tipo: "entrada", par: "stock" });
    } else if (m.tipo === "traspaso") {
      const destino = campoBarra(m.destino);
      poner(m.productoId, { t, campo: origen, delta: -cant, tipo: "salida", par: destino });
      poner(m.productoId, { t, campo: destino, delta: cant, tipo: "entrada", par: origen });
    } else if (m.tipo === "baja") {
      poner(m.productoId, { t, campo: origen, delta: -cant, tipo: "salida" });
    }
  });

  comprasInventario.forEach((c) => {
    poner(c.productoId, { t: ms(c.fecha), campo: campoBarra(c.destino), delta: Number(c.cantidad || 0), tipo: "entrada" });
  });

  return porProducto;
}

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Saldo de UN producto en el momento t, sumando las ubicaciones `campos`.
export function saldoEn(producto, flujos, campos, t) {
  let saldo = campos.reduce((s, c) => s + Number(producto?.[c] || 0), 0);
  (flujos || []).forEach((f) => {
    if (f.t > t && campos.includes(f.campo)) saldo -= f.delta; // se deshace lo ocurrido después de t
  });
  return saldo;
}

// Apertura, entradas, salidas, vendido y saldo final de cada producto en un evento.
// ventana = { inicio, fin } en milisegundos.
export function saldosDeEvento({ productos, flujosPorProducto, campos, ventana }) {
  const resultado = {};
  productos.forEach((p) => {
    const flujos = flujosPorProducto[p.id] || [];
    const apertura = saldoEn(p, flujos, campos, ventana.inicio);
    const final = saldoEn(p, flujos, campos, ventana.fin);
    let entradas = 0, salidas = 0, vendido = 0;
    flujos.forEach((f) => {
      if (f.t <= ventana.inicio || f.t > ventana.fin || !campos.includes(f.campo)) return;
      if (f.tipo === "venta") vendido += -f.delta;
      else if (f.par && campos.includes(f.par)) return; // traslado entre ubicaciones incluidas: no cambia el total
      else if (f.delta > 0) entradas += f.delta;
      else salidas += -f.delta;
    });
    resultado[p.id] = { apertura: r2(apertura), entradas: r2(entradas), salidas: r2(salidas), vendido: r2(vendido), final: r2(final) };
  });
  return resultado;
}

// Cuándo empezó y terminó un evento: desde la primera apertura de caja hasta la última venta
// o cierre. Si alguna caja sigue abierta, el evento llega hasta ahora.
export function ventanaDeEvento({ evento, aperturas = [], ventas = [], eventoIdDe }) {
  const delEvento = aperturas.filter((a) => eventoIdDe.apertura(a) === evento.id);
  const ventasEv = ventas.filter((v) => eventoIdDe.registro(v) === evento.id);
  const inicio = Math.min(
    ...[...delEvento.map((a) => ms(a.fecha)), ...ventasEv.map((v) => ms(v.fecha)), ms(evento.inicio)].filter(Boolean)
  );
  const hayAbierta = delEvento.some((a) => a.estado !== "cerrada");
  const fin = hayAbierta
    ? Date.now()
    : Math.max(...delEvento.map((a) => ms(a.cerradaEn)), ...ventasEv.map((v) => ms(v.fecha)), inicio);
  return { inicio: Number.isFinite(inicio) ? inicio : 0, fin };
}