import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crearSistema } from '../src/main/sistema.js';

// Un ayudante falso (PowerShell) que responde al mismo protocolo y anota cada
// pedido que recibe, para comprobar qué le manda la app y qué guarda en disco.
const AYUDANTE_FALSO = (log) => `
$log = '${log.replace(/\\/g, '\\\\')}'
while ($true) {
  $l = [Console]::In.ReadLine()
  if ($null -eq $l) { break }
  if ($l.Trim() -eq '') { continue }
  $p = $l | ConvertFrom-Json
  Add-Content -Path $log -Value $l
  $v = $null
  switch ($p.cmd) {
    'silenciar' { $v = @('10|chrome|v|1|0.15', '11|vlc|m|0|0') }
    'proceso' { $v = 'x' }
    'editable' { $v = 'si' }
  }
  $r = @{ id = $p.id; ok = $true; valor = $v }
  [Console]::Out.WriteLine(($r | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}
`;

describe.skipIf(process.platform !== 'win32')('sistema: bajar o silenciar el audio y recuperarlo', () => {
  let dir;
  let ruta;
  let log;
  let archivo;
  const sistemas = [];

  const pedidos = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) : []);
  const crear = (extra = {}) => {
    const s = crearSistema({ ruta, timeoutMs: 8000, timeoutArranqueMs: 15000, procesoPropio: 'HablaAgentica', archivoSilenciados: archivo, ...extra });
    sistemas.push(s);
    return s;
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-'));
    ruta = path.join(dir, 'falso.ps1');
    log = path.join(dir, 'pedidos.log');
    archivo = path.join(dir, 'silenciados.json');
    fs.writeFileSync(ruta, AYUDANTE_FALSO(log));
  });
  afterEach(() => {
    while (sistemas.length) sistemas.pop().cerrar();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('silenciar manda el nivel y el nombre de la app propia, y lo anota en disco', async () => {
    const s = crear();
    await s.silenciar(0.15);
    const p = pedidos().find((x) => x.cmd === 'silenciar');
    expect(p).toMatchObject({ excluir: 'HablaAgentica', nivel: 0.15 });
    expect(s.haySilenciados()).toBe(true);
    expect(JSON.parse(fs.readFileSync(archivo, 'utf8')).items).toEqual(['10|chrome|v|1|0.15', '11|vlc|m|0|0']);
  }, 30000);

  it('sin nivel, silencia (nivel 0)', async () => {
    const s = crear();
    await s.silenciar();
    expect(pedidos().find((x) => x.cmd === 'silenciar').nivel).toBe(0);
  }, 30000);

  it('restaurar devuelve exactamente lo que se bajó y borra el archivo', async () => {
    const s = crear();
    await s.silenciar(0.15);
    await s.restaurarAudio();
    const p = pedidos().find((x) => x.cmd === 'restaurar');
    expect(p.items).toEqual(['10|chrome|v|1|0.15', '11|vlc|m|0|0']);
    expect(s.haySilenciados()).toBe(false);
    expect(fs.existsSync(archivo)).toBe(false);
  }, 30000);

  it('tras un cierre a la fuerza, al abrir de nuevo recupera el sonido por nombre', async () => {
    // La app anterior dejó anotado lo que había bajado y no alcanzó a devolverlo.
    fs.writeFileSync(archivo, JSON.stringify({ items: ['999|firefox|m|0|0', '998|vlc|v|0.8|0.12'] }));
    const s = crear();
    await s.calentar();
    const p = pedidos().find((x) => x.cmd === 'recuperar');
    expect(p.items).toEqual(['999|firefox|m|0|0', '998|vlc|v|0.8|0.12']);
    expect(fs.existsSync(archivo)).toBe(false);
  }, 40000);

  it('si no quedó nada anotado, no pide recuperar', async () => {
    const s = crear();
    await s.calentar();
    expect(pedidos().find((x) => x.cmd === 'recuperar')).toBeUndefined();
  }, 40000);

  it('un archivo dañado no impide arrancar', async () => {
    fs.writeFileSync(archivo, '{esto no es json');
    const s = crear();
    await expect(s.calentar()).resolves.not.toThrow();
    expect(pedidos().find((x) => x.cmd === 'recuperar')).toBeUndefined();
  }, 40000);

  it('sin archivo configurado funciona igual (solo no se puede recuperar)', async () => {
    const s = crear({ archivoSilenciados: null });
    await s.silenciar(0);
    await s.restaurarAudio();
    expect(pedidos().find((x) => x.cmd === 'restaurar').items).toHaveLength(2);
    expect(fs.existsSync(archivo)).toBe(false);
  }, 30000);
});
