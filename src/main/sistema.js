// Wrapper del ayudante PowerShell (ventana activa, teclas y silenciar audio).
const fs = require('node:fs');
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

function crearSistema({ ruta = rutaAyudante(), timeoutMs = TIMEOUT_MS, timeoutArranqueMs = TIMEOUT_ARRANQUE_MS, procesoPropio = PROCESO_PROPIO, archivoSilenciados = null } = {}) {
  let hijo = null;
  // Lo que se bajó o silenció (una línea por app, ver ayudante.ps1). Se guarda
  // aquí (y no solo en el ayudante) para poder devolver el sonido aunque el
  // ayudante se reinicie, y también en disco: Windows recuerda el volumen de
  // cada app, así que si la app se cierra a la fuerza hay que deshacerlo al
  // volver a abrirla.
  let silenciados = [];
  const guardarSilenciados = () => {
    if (!archivoSilenciados) return;
    try {
      if (silenciados.length) fs.writeFileSync(archivoSilenciados, JSON.stringify({ items: silenciados }));
      else fs.rmSync(archivoSilenciados, { force: true });
    } catch { /* sin permiso de escritura: solo se pierde la recuperación */ }
  };
  async function recuperarSilenciados() {
    if (!archivoSilenciados) return;
    let items;
    try { items = JSON.parse(fs.readFileSync(archivoSilenciados, 'utf8')).items; } catch { return; }
    if (!Array.isArray(items) || !items.length) { fs.rmSync(archivoSilenciados, { force: true }); return; }
    try {
      await pedir('recuperar', { items: items.map(String) }, 8000);
      fs.rmSync(archivoSilenciados, { force: true });
    } catch { /* se reintenta en el próximo arranque */ }
  }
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
    calentar: async () => {
      await pedir('proceso').catch(() => {});
      await pedir('editable', {}, 10000).catch(() => {});
      await recuperarSilenciados();
    },
    procesoActivo: () => pedir('proceso').then((v) => v || '').catch(() => ''),
    // Identificador de la ventana activa ('' si no se pudo) y volver a
    // activarla antes de pegar.
    ventanaActiva: () => pedir('ventana').then((v) => (v && v !== '0' ? String(v) : '')).catch(() => ''),
    activarVentana: (ventana) => (ventana ? pedir('activar', { ventana }, 1500).then((v) => v === true).catch(() => false) : Promise.resolve(false)),
    // Baja o silencia las demás apps (no la propia): nivel 0 las silencia;
    // entre 0 y 1 baja su volumen a esa fracción.
    silenciar: (nivel = 0) => pedir('silenciar', { excluir: procesoPropio, nivel })
      .then((items) => {
        const lista = Array.isArray(items) ? items : items ? [items] : [];
        silenciados = [...new Set([...silenciados, ...lista.map(String)])];
        guardarSilenciados();
      })
      .catch(() => {}),
    // null si no se pudo consultar (en ese caso no se corrige nada).
    teclasAbajo: (codigos) => pedir('teclas', { codigos }).then((v) => (Array.isArray(v) ? v : v == null ? [] : [v])).catch(() => null),
    restaurarAudio: () => {
      const items = silenciados;
      silenciados = [];
      return pedir('restaurar', { items })
        .then(() => guardarSilenciados())
        .catch(() => { silenciados = [...new Set([...silenciados, ...items])]; });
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
