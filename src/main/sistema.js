// Wrapper del ayudante PowerShell (ventana activa, teclas y silenciar audio).
const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');

const TIMEOUT_MS = 1500;
const TIMEOUT_ARRANQUE_MS = 8000; // la primera petición compila el C#
const TIMEOUTS_PARA_REINICIAR = 3;

function rutaAyudante() {
  // Empaquetada, el .ps1 vive desempaquetado junto al asar.
  return path.join(__dirname, 'ayudante.ps1').replace('app.asar', 'app.asar.unpacked');
}

// Nombre del proceso de la app (HablaAgentica, o electron en desarrollo):
// su audio no se silencia, para que los tonos siempre se oigan.
const PROCESO_PROPIO = path.basename(process.execPath, path.extname(process.execPath));

function crearSistema({ ruta = rutaAyudante(), timeoutMs = TIMEOUT_MS, timeoutArranqueMs = TIMEOUT_ARRANQUE_MS, procesoPropio = PROCESO_PROPIO } = {}) {
  let hijo = null;
  // PID de las apps que se silenciaron. Se guardan aquí (y no solo en el
  // ayudante) para poder devolverles el sonido aunque el ayudante se reinicie.
  let silenciados = [];
  let siguienteId = 1;
  let recienArrancado = false;
  let timeoutsSeguidos = 0;
  let reinicios = 0;
  const pendientes = new Map();

  function arrancar() {
    const esteHijo = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ruta], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    hijo = esteHijo;
    // Sin estos oyentes, un PowerShell bloqueado o muerto tumbaría la app.
    esteHijo.on('error', () => {});
    esteHijo.stdin.on('error', () => {});
    readline.createInterface({ input: esteHijo.stdout }).on('line', (linea) => {
      let r;
      try { r = JSON.parse(linea.replace(/^﻿/, '')); } catch { return; }
      const p = pendientes.get(r.id);
      if (!p) return;
      pendientes.delete(r.id);
      clearTimeout(p.timer);
      timeoutsSeguidos = 0;
      if (r.ok) p.resolver(r.valor);
      else p.rechazar(new Error(r.valor));
    });
    esteHijo.on('exit', () => {
      if (hijo === esteHijo) hijo = null;
      for (const p of pendientes.values()) { clearTimeout(p.timer); p.rechazar(new Error('ayudante terminó')); }
      pendientes.clear();
    });
  }

  function cerrar() {
    if (!hijo) return;
    const h = hijo;
    hijo = null;
    try { h.stdin.end(); } catch { /* ya cerrado */ }
    h.kill();
  }

  function pedir(cmd, extra = {}, esperaPropia) {
    if (!hijo) { arrancar(); recienArrancado = true; }
    const id = siguienteId++;
    return new Promise((resolver, rechazar) => {
      const espera = esperaPropia || (recienArrancado ? timeoutArranqueMs : timeoutMs);
      recienArrancado = false;
      const timer = setTimeout(() => {
        pendientes.delete(id);
        rechazar(new Error('timeout del ayudante'));
        // Un ayudante colgado (p. ej. una llamada de audio trabada) se reinicia.
        if (++timeoutsSeguidos >= TIMEOUTS_PARA_REINICIAR) {
          timeoutsSeguidos = 0;
          reinicios++;
          cerrar();
        }
      }, espera);
      pendientes.set(id, { resolver, rechazar, timer });
      hijo.stdin.write(`${JSON.stringify({ id, cmd, ...extra })}\n`);
    });
  }

  return {
    // La primera petición compila el C# y tarda más; precalentar al arrancar.
    calentar: () => pedir('proceso').then(() => pedir('editable', {}, 10000)).catch(() => {}),
    procesoActivo: () => pedir('proceso').then((v) => v || '').catch(() => ''),
    // Identificador de la ventana activa ('' si no se pudo) y volver a
    // activarla antes de pegar.
    ventanaActiva: () => pedir('ventana').then((v) => (v && v !== '0' ? String(v) : '')).catch(() => ''),
    activarVentana: (ventana) => (ventana ? pedir('activar', { ventana }, 1500).then((v) => v === true).catch(() => false) : Promise.resolve(false)),
    // Silencia las demás apps (no la propia).
    silenciar: () => pedir('silenciar', { excluir: procesoPropio })
      .then((pids) => { if (Array.isArray(pids)) silenciados = [...new Set([...silenciados, ...pids])]; })
      .catch(() => {}),
    // null si no se pudo consultar (en ese caso no se corrige nada).
    teclasAbajo: (codigos) => pedir('teclas', { codigos }).then((v) => (Array.isArray(v) ? v : v == null ? [] : [v])).catch(() => null),
    restaurarAudio: () => {
      const pids = silenciados;
      silenciados = [];
      return pedir('restaurar', { pids }).catch(() => { silenciados = [...new Set([...silenciados, ...pids])]; });
    },
    // Texto del campo activo (UI Automation) o null. La primera vez carga las
    // librerías y tarda más.
    // 'si' | 'no' | 'desconocido': ¿hay un campo de texto con el foco para pegar?
    campoEditable: () => pedir('editable', {}, 2000).then((v) => (v === 'si' || v === 'no' ? v : 'desconocido')).catch(() => 'desconocido'),
    textoEnfocado: () => pedir('texto', {}, 5000).then((v) => (typeof v === 'string' && v ? v : null)).catch(() => null),
    // ¿Quedaron apps silenciadas? (para devolverles el sonido si algo falló)
    haySilenciados: () => silenciados.length > 0,
    cerrar,
    reinicios: () => reinicios,
  };
}

module.exports = { crearSistema };
