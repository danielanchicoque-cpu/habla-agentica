// Dónde va la ventana de la pastilla. La pastilla solo tiene tres lugares
// fijos, centrada en un borde: abajo, a la izquierda o a la derecha. En los
// lados va vertical. Se guarda el lado y la pantalla (no coordenadas), así
// que siempre queda dentro de una pantalla que existe: si esa pantalla ya no
// está o cambió de tamaño, se recalcula sobre la principal.
const LADOS = ['abajo', 'izquierda', 'derecha'];
const LADO_POR_DEFECTO = 'abajo';
const MARGEN_INFERIOR = 40; // abajo, como siempre estuvo
const MARGEN_BORDE = 16; // a los lados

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

// Al soltar la pastilla tras arrastrarla: si el cursor quedó en la franja
// izquierda o derecha de su pantalla, va a ese lado; si no, abajo.
const FRANJA_LATERAL = 0.2;
function ladoMasCercano(cursor, r) {
  const relX = (cursor.x - r.x) / r.width;
  if (relX < FRANJA_LATERAL) return 'izquierda';
  if (relX > 1 - FRANJA_LATERAL) return 'derecha';
  return 'abajo';
}

// Dónde va la tarjeta de "Copiar": junto a la pastilla, hacia el centro de
// la pantalla (encima si está abajo, al lado si está en un costado), y
// siempre dentro del área de trabajo.
const SEPARACION_TARJETA = 6;
function rectTarjeta(lado, ventana, r, { ancho, alto }) {
  const l = ladoValido(lado);
  let x;
  let y;
  if (l === 'izquierda' || l === 'derecha') {
    x = l === 'izquierda' ? ventana.x + ventana.width + SEPARACION_TARJETA : ventana.x - ancho - SEPARACION_TARJETA;
    y = Math.round(ventana.y + (ventana.height - alto) / 2);
  } else {
    x = Math.round(ventana.x + (ventana.width - ancho) / 2);
    y = ventana.y - alto + 8; // la pastilla está pegada al fondo de su ventana
  }
  x = Math.min(Math.max(x, r.x), r.x + r.width - ancho);
  y = Math.min(Math.max(y, r.y), r.y + r.height - alto);
  return { x, y, width: ancho, height: alto };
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

// ¿Qué botón de la pastilla (✕ o ✓) está bajo el cursor? `botones` son las
// cajas de cada botón dentro de la ventana (ancho 0 si no se ven). Sirve para
// reconocer el clic desde el gancho global del mouse: Windows no siempre le
// entrega el clic a una ventana transparente que deja pasar los clics.
const MARGEN_BOTON = 2;
function botonBajoCursor(cursor, ventana, botones) {
  if (!botones) return null;
  for (const [accion, b] of Object.entries(botones)) {
    if (!b || !(b.width > 0) || !(b.height > 0)) continue;
    const x = ventana.x + b.x;
    const y = ventana.y + b.y;
    if (cursor.x >= x - MARGEN_BOTON && cursor.x <= x + b.width + MARGEN_BOTON
      && cursor.y >= y - MARGEN_BOTON && cursor.y <= y + b.height + MARGEN_BOTON) return accion;
  }
  return null;
}

module.exports = { botonBajoCursor, posicionPastilla, rectEnLado, rectTarjeta, ladoMasCercano, cursorSobrePastilla, tamVentana, LADOS };
