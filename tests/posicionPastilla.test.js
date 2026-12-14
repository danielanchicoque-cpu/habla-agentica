import { describe, it, expect } from 'vitest';
import { posicionPastilla, rectTarjeta, ladoMasCercano, cursorSobrePastilla } from '../src/main/posicionPastilla.js';

const tam = { ancho: 300, alto: 64 };

describe('cursorSobrePastilla', () => {
  const ventana = { x: 810, y: 936, width: 300, height: 64 };
  const rect = { x: 131, y: 48, width: 38, height: 8 }; // pastilla en reposo dentro de la ventana
  it('detecta el cursor encima, con un margen para que sea fácil apuntarle', () => {
    expect(cursorSobrePastilla({ x: 960, y: 988 }, ventana, rect)).toBe(true);
    expect(cursorSobrePastilla({ x: 938, y: 981 }, ventana, rect)).toBe(true);
  });
  it('fuera de la pastilla (aunque dentro de la ventana) es false', () => {
    expect(cursorSobrePastilla({ x: 820, y: 940 }, ventana, rect)).toBe(false);
    expect(cursorSobrePastilla({ x: 960, y: 900 }, ventana, rect)).toBe(false);
  });
  it('sin rectángulo conocido es false', () => {
    expect(cursorSobrePastilla({ x: 960, y: 988 }, ventana, null)).toBe(false);
  });
});

describe('posicionPastilla', () => {
  const principal = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  const segunda = { id: 2, workArea: { x: 1920, y: 0, width: 1280, height: 1000 } };

  it('sin nada guardado va abajo al centro de la pantalla principal', () => {
    expect(posicionPastilla(null, [principal], principal, tam)).toEqual({ lado: 'abajo', pantalla: 1, x: 810, y: 1040 - 64 - 40, width: 300, height: 64 });
  });

  it('una posición vieja en coordenadas (que pudo quedar fuera de pantalla) vuelve abajo', () => {
    expect(posicionPastilla({ x: 195, y: 1229 }, [principal], principal, tam)).toMatchObject({ lado: 'abajo', x: 810, y: 936 });
  });

  it('ya no hay lugar arriba: una pastilla guardada arriba vuelve abajo', () => {
    expect(posicionPastilla({ lado: 'arriba', pantalla: 1 }, [principal], principal, tam)).toMatchObject({ lado: 'abajo', y: 936 });
  });

  it('a los lados va centrada y vertical (la ventana se gira)', () => {
    expect(posicionPastilla({ lado: 'izquierda', pantalla: 1 }, [principal], principal, tam)).toEqual({ lado: 'izquierda', pantalla: 1, x: 16, y: 370, width: 64, height: 300 });
    expect(posicionPastilla({ lado: 'derecha', pantalla: 1 }, [principal], principal, tam)).toEqual({ lado: 'derecha', pantalla: 1, x: 1920 - 64 - 16, y: 370, width: 64, height: 300 });
  });

  it('respeta la segunda pantalla si sigue conectada', () => {
    expect(posicionPastilla({ lado: 'derecha', pantalla: 2 }, [principal, segunda], principal, tam)).toMatchObject({ pantalla: 2, x: 1920 + 1280 - 64 - 16, y: 350 });
  });

  it('si la pantalla ya no existe, conserva el lado en la principal', () => {
    expect(posicionPastilla({ lado: 'derecha', pantalla: 2 }, [principal], principal, tam)).toMatchObject({ lado: 'derecha', pantalla: 1, x: 1840 });
  });

  it('un lado desconocido se toma como abajo', () => {
    expect(posicionPastilla({ lado: 'diagonal', pantalla: 1 }, [principal], principal, tam)).toMatchObject({ lado: 'abajo' });
  });
});

describe('rectTarjeta', () => {
  const r = { x: 0, y: 0, width: 1920, height: 1040 };
  const t = { ancho: 420, alto: 168 };
  it('abajo va encima de la pastilla, centrada', () => {
    expect(rectTarjeta('abajo', { x: 810, y: 936, width: 300, height: 64 }, r, t)).toEqual({ x: 750, y: 776, width: 420, height: 168 });
  });
  it('a los lados va junto a la pastilla, hacia adentro', () => {
    expect(rectTarjeta('izquierda', { x: 16, y: 370, width: 64, height: 300 }, r, t)).toEqual({ x: 86, y: 436, width: 420, height: 168 });
    expect(rectTarjeta('derecha', { x: 1840, y: 370, width: 64, height: 300 }, r, t)).toEqual({ x: 1414, y: 436, width: 420, height: 168 });
  });
});

describe('ladoMasCercano', () => {
  const r = { x: 0, y: 0, width: 1920, height: 1040 };
  it('en la franja izquierda o derecha va a ese lado; si no, abajo', () => {
    expect(ladoMasCercano({ x: 900, y: 1000 }, r)).toBe('abajo');
    expect(ladoMasCercano({ x: 900, y: 30 }, r)).toBe('abajo'); // no hay lugar arriba
    expect(ladoMasCercano({ x: 40, y: 500 }, r)).toBe('izquierda');
    expect(ladoMasCercano({ x: 60, y: 30 }, r)).toBe('izquierda');
    expect(ladoMasCercano({ x: 1880, y: 500 }, r)).toBe('derecha');
  });
  it('funciona en una segunda pantalla', () => {
    expect(ladoMasCercano({ x: 1950, y: 500 }, { x: 1920, y: 0, width: 1280, height: 1000 })).toBe('izquierda');
  });
});

describe('botonBajoCursor', () => {
  const { botonBajoCursor } = require('../src/main/posicionPastilla');
  const ventana = { x: 1000, y: 500, width: 300, height: 64 };
  const botones = { cancelar: { x: 92, y: 30, width: 20, height: 20 }, detener: { x: 188, y: 30, width: 20, height: 20 } };

  it('reconoce el botón bajo el cursor en coordenadas de pantalla', () => {
    expect(botonBajoCursor({ x: 1100, y: 540 }, ventana, botones)).toBe('cancelar');
    expect(botonBajoCursor({ x: 1198, y: 540 }, ventana, botones)).toBe('detener');
  });
  it('da un pequeño margen alrededor del botón', () => {
    expect(botonBajoCursor({ x: 1090, y: 528 }, ventana, botones)).toBe('cancelar');
  });
  it('no devuelve nada fuera de los botones', () => {
    expect(botonBajoCursor({ x: 1150, y: 540 }, ventana, botones)).toBe(null);
  });
  it('ignora botones ocultos (ancho 0) y la falta de datos', () => {
    expect(botonBajoCursor({ x: 1000, y: 500 }, ventana, { cancelar: { x: 0, y: 0, width: 0, height: 0 } })).toBe(null);
    expect(botonBajoCursor({ x: 1000, y: 500 }, ventana, undefined)).toBe(null);
  });
});
