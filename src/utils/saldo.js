// Saldos de inventario por EVENTO y por BARRA.
//
// El stock de cada barra (stockInterior, stockSemicubierto, stockPalmera) es un número
// que vive en el producto y se va descontando con cada venta, así que ya "pasa" de un
// evento al siguiente. Lo que faltaba era dejar constancia de cuánto había AL ABRIR y
// AL CERRAR cada caja. Ahora cada apertura guarda una foto del stock de su barra
// (stockApertura) y cada cierre otra (stockCierre). Con eso:
//
//   apertura del evento siguiente = saldo con el que cerró el evento anterior
//   saldo = apertura + entradas (distribución/compras) − consumo de ventas
//
// Ej.: el evento anterior abrió con 5 y vendió 3 → cierra con 2 → el siguiente abre con 2.

import { BARRAS, campoBarra } from "./barras";
import { eventoDeApertura } from "./Evento";

const r4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;

// Foto del stock de una barra: { productoId: cantidad }.
export function fotoStockBarra(productos, barraValor) {
  const campo = campoBarra(barraValor);
  const foto = {};
  (productos || []).forEach((p) => {
    foto[p.id] = r4(p[campo]);
  });
  return foto;
}

// Lo que gastó una venta del inventario (un trago o vaso gasta fracciones de botella).
function consumoDeVenta(v) {
  if (Array.isArray(v.consumo) && v.consumo.length > 0) return v.consumo;
  return [{ productoId: v.productoId, cantidad: v.cantidad }];
}

const enRango = (fecha, desdeMs, hastaMs) => {
  const t = new Date(fecha).getTime();
  return Number.isFinite(t) && t >= desdeMs && t <= hastaMs;
};

// Calcula, por producto, apertura / entradas / venta / final / saldo de un evento.
// barraValor = null → suma de todas las barras que operaron en el evento.
export function saldosDelEvento({
  eventoId,
  barraValor = null,
  productos = [],
  aperturas = [],
  ventasEvento = [],
  movimientosBarra = [],
  comprasInventario = [],
}) {
  const vacio = { disponible: false, incompleto: false, porProducto: {} };
  if (!eventoId || eventoId === "todos") return vacio;

  const barras = barraValor ? [barraValor] : BARRAS.map((b) => b.valor);
  const porProducto = {};
  const fila = (id) => {
    if (!porProducto[id]) porProducto[id] = { apertura: 0, entradas: 0, venta: 0, final: 0, saldo: 0, saldoReal: false };
    return porProducto[id];
  };

  let disponible = false;
  let incompleto = false;
  const ahora = Date.now();

  barras.forEach((barra) => {
    const aps = aperturas
      .filter((a) => !a.duplicadaDe && a.barra === barra && eventoDeApertura(a).id === eventoId)
      .sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
    const hayVentas = ventasEvento.some((v) => v.barra === barra);
    const primera = aps.find((a) => a.stockApertura);
    if (!primera) {
      // La barra vendió pero su apertura es anterior a esta función: no hay foto.
      if (aps.length > 0 || hayVentas) incompleto = true;
      return;
    }
    disponible = true;

    const todasCerradas = aps.every((a) => a.estado === "cerrada");
    const desde = new Date(primera.fecha).getTime();
    const cierres = aps.filter((a) => a.estado === "cerrada" && a.cerradaEn).sort((a, b) => new Date(b.cerradaEn) - new Date(a.cerradaEn));
    const ultimoCierre = cierres[0];
    const hasta = todasCerradas && ultimoCierre ? new Date(ultimoCierre.cerradaEn).getTime() : ahora;
    const campo = campoBarra(barra);

    // Entradas netas a esta barra mientras estuvo en operación (distribución, traspasos, bajas, compras).
    const entradas = {};
    const sumar = (id, cant) => {
      entradas[id] = (entradas[id] || 0) + cant;
    };
    movimientosBarra
      .filter((m) => enRango(m.fecha, desde, hasta))
      .forEach((m) => {
        const cant = Number(m.cantidad || 0);
        if (m.tipo === "ingreso" && m.barra === barra) sumar(m.productoId, cant);
        else if (m.tipo === "traspaso") {
          if (m.barra === barra) sumar(m.productoId, -cant);
          if (m.destino === barra) sumar(m.productoId, cant);
        } else if (m.tipo === "baja" && m.barra === barra) sumar(m.productoId, -cant);
      });
    comprasInventario
      .filter((c) => c.destino === barra && enRango(c.fecha, desde, hasta))
      .forEach((c) => sumar(c.productoId, Number(c.cantidad || 0)));

    const venta = {};
    ventasEvento
      .filter((v) => v.barra === barra)
      .forEach((v) => {
        consumoDeVenta(v).forEach((c) => {
          if (c.productoId) venta[c.productoId] = (venta[c.productoId] || 0) + Number(c.cantidad || 0);
        });
      });

    const fotoCierre = ultimoCierre?.stockCierre || null;
    productos.forEach((p) => {
      const apertura = Number(primera.stockApertura[p.id] || 0);
      const ent = entradas[p.id] || 0;
      const vta = venta[p.id] || 0;
      if (!apertura && !ent && !vta && !(fotoCierre && fotoCierre[p.id]) && !(!todasCerradas && Number(p[campo] || 0))) return;
      const f = fila(p.id);
      f.apertura += apertura;
      f.entradas += ent;
      f.venta += vta;
      f.final += apertura + ent - vta;
      if (todasCerradas && fotoCierre) {
        f.saldo += Number(fotoCierre[p.id] || 0);
        f.saldoReal = true;
      } else if (!todasCerradas) {
        // Evento en curso: el saldo es lo que hay ahora en la barra.
        f.saldo += Number(p[campo] || 0);
        f.saldoReal = true;
      } else {
        f.saldo += apertura + ent - vta;
      }
    });
  });

  Object.values(porProducto).forEach((f) => {
    f.apertura = r4(f.apertura);
    f.entradas = r4(f.entradas);
    f.venta = r4(f.venta);
    f.final = r4(f.final);
    f.saldo = r4(f.saldo);
  });

  return { disponible, incompleto, porProducto };
}