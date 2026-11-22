// Dónde va la ventana de la pastilla. La pastilla solo tiene cuatro lugares
// fijos, centrada en un borde: abajo, arriba, izquierda o derecha. En los
// lados va vertical. Se guarda el lado y la pantalla (no coordenadas), así
// que siempre queda dentro de una pantalla que existe: si esa pantalla ya no
// está o cambió de tamaño, se recalcula sobre la principal.
const LADOS = ['abajo', 'arriba', 'izquierda', 'derecha'];
const LADO_POR_DEFECTO = 'abajo';
const MARGEN_INFERIOR = 40; // abajo, como siempre estuvo
const MARGEN_BORDE = 16; // arriba y a los lados

function ladoValido(lado) {
  return LADOS.includes(lado) ? lado : LADO_POR_DEFECTO;
}

const esVertical = (lado) => lado === 'izquierda' || lado === 'derecha';

// Tamaño de la ventana según el lado: en los lados se gira.
function tamVentana(lado, { ancho, alto }) {
  return esVertical(lado) ? { ancho: alto, alto: ancho } : { ancho, alto };
}

// Rectángulo de la ventana para un lado dentro de un área de trabajo.
function rectEnLado(lado, r, tam) {
  const l = ladoValido(lado);
  const { ancho, alto } = tamVentana(l, tam);
  const centroX = Math.round(r.x + (r.width - ancho) / 2);
  const centroY = Math.round(r.y + (r.height - alto) / 2);
  const pos = {
    abajo: { x: centroX, y: r.y + r.height - alto - MARGEN_INFERIOR },
    arriba: { x: centroX, y: r.y + MARGEN_BORDE },
    izquierda: { x: r.x + MARGEN_BORDE, y: centroY },
    derecha: { x: r.x + r.width - ancho - MARGEN_BORDE, y: centroY },
  }[l];
  return { ...pos, width: ancho, height: alto };
}

// `guardada`: { lado, pantalla } (pantalla = id de la pantalla). Las versiones
// viejas guardaban { x, y }: eso se ignora y la pastilla vuelve abajo.
function posicionPastilla(guardada, pantallas, principal, tam) {
  const lado = ladoValido(guardada && guardada.lado);
  const pantalla = (guardada && pantallas.find((p) => p.id === guardada.pantalla)) || principal;
  return { lado, pantalla: pantalla.id, ...rectEnLado(lado, pantalla.workArea, tam) };
}

// Al soltar la pastilla tras arrastrarla: el borde más cercano al cursor,
// en la pantalla donde está el cursor.
function ladoMasCercano(cursor, r) {
  const distancias = {
    abajo: r.y + r.height - cursor.y,
    arriba: cursor.y - r.y,
    izquierda: cursor.x - r.x,
    derecha: r.x + r.width - cursor.x,
  };
  return LADOS.reduce((mejor, l) => (distancias[l] < distancias[mejor] ? l : mejor), LADO_POR_DEFECTO);
}

// ¿El cursor (coordenadas de pantalla) está sobre la pastilla? `rect` es la
// pastilla dentro de la ventana; el margen la hace más fácil de agarrar.
const MARGEN_PUNTERO = 6;
function cursorSobrePastilla(cursor, ventana, rect) {
  if (!rect) return false;
  const x = ventana.x + rect.x;
  const y = ventana.y + rect.y;
  return cursor.x >= x - MARGEN_PUNTERO && cursor.x <= x + rect.width + MARGEN_PUNTERO
    && cursor.y >= y - MARGEN_PUNTERO && cursor.y <= y + rect.height + MARGEN_PUNTERO;
}

module.exports = { posicionPastilla, rectEnLado, ladoMasCercano, cursorSobrePastilla, tamVentana, LADOS };
