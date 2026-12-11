import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crearOrquestador } from '../src/main/orquestador.js';
import { crearAlmacen } from '../src/main/almacen.js';
import { copiaFabrica } from '../src/main/promptsFabrica.js';

// Qué hace la app con el sonido de las demás apps mientras se dicta.

let almacen;
let llamadasSilenciar;
let restauraciones;
let deps;

function crear() {
  return crearOrquestador(deps);
}
const ajustes = (extra) => almacen.escribir('ajustes', { sonidos: true, micId: 'm', ...extra });

// Empieza a grabar y deja pasar el tiempo que la app espera antes de bajar el sonido.
async function empezar(o) {
  o.iniciar('dictado');
  o.grabacionIniciada();
  await new Promise((r) => setTimeout(r, 260));
}

beforeEach(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orq-audio-'));
  almacen = crearAlmacen(dir);
  almacen.escribir('prompts', copiaFabrica());
  almacen.escribir('diccionario', { palabras: [], snippets: [] });
  llamadasSilenciar = [];
  restauraciones = 0;
  deps = {
    almacen,
    dirAudios: path.join(dir, 'audios'),
    generarId: () => 'id1',
    ahora: () => new Date('2026-12-11T12:00:00Z'),
    secretos: { obtenerKey: async () => 'gsk_k' },
    sistema: {
      procesoActivo: async () => 'notepad',
      silenciar: async (nivel) => { llamadasSilenciar.push(nivel); },
      restaurarAudio: async () => { restauraciones++; },
    },
    pegador: { pegar: async () => {}, copiarSeleccion: async () => '' },
    pastilla: { enviar() {} },
    groq: { transcribir: async () => 'hola', pulir: async () => 'Hola.' },
  };
});

describe('sonido de las demás apps al dictar', () => {
  it('por defecto baja el volumen al 15 % (no silencia del todo)', async () => {
    ajustes({});
    await empezar(crear());
    expect(llamadasSilenciar).toEqual([0.15]);
  });

  it('con "bajar" baja el volumen', async () => {
    ajustes({ audioAlDictar: 'bajar' });
    await empezar(crear());
    expect(llamadasSilenciar).toEqual([0.15]);
  });

  it('con "silenciar" las silencia por completo (nivel 0)', async () => {
    ajustes({ audioAlDictar: 'silenciar' });
    await empezar(crear());
    expect(llamadasSilenciar).toEqual([0]);
  });

  it('con "nada" no toca el sonido', async () => {
    ajustes({ audioAlDictar: 'nada' });
    await empezar(crear());
    expect(llamadasSilenciar).toEqual([]);
  });

  it('quien tenía el interruptor viejo apagado sigue sin que se toque el sonido', async () => {
    ajustes({ silenciarAudio: false });
    await empezar(crear());
    expect(llamadasSilenciar).toEqual([]);
  });

  it('quien tenía el interruptor viejo encendido pasa a bajar el volumen', async () => {
    ajustes({ silenciarAudio: true });
    await empezar(crear());
    expect(llamadasSilenciar).toEqual([0.15]);
  });

  it('una elección nueva manda sobre el interruptor viejo', async () => {
    ajustes({ silenciarAudio: false, audioAlDictar: 'silenciar' });
    await empezar(crear());
    expect(llamadasSilenciar).toEqual([0]);
  });

  it('un valor desconocido se trata como el de por defecto', async () => {
    ajustes({ audioAlDictar: 'cualquier-cosa' });
    await empezar(crear());
    expect(llamadasSilenciar).toEqual([0.15]);
  });

  it('al terminar o cancelar siempre se devuelve el sonido', async () => {
    ajustes({});
    const o = crear();
    await empezar(o);
    await o.cancelar();
    expect(restauraciones).toBeGreaterThanOrEqual(1);
  });
});
