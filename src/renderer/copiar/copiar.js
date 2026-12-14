// Tarjeta que muestra un dictado cuando no había dónde pegarlo.
const elTarjeta = document.getElementById('tarjeta');
const texto = document.getElementById('texto');
const btnCopiar = document.getElementById('copiar');

window.puenteCopiar.on('copiar:mostrar', (contenido) => {
  texto.textContent = contenido;
  texto.scrollTop = 0;
  btnCopiar.textContent = 'Copiar';
  btnCopiar.classList.remove('hecho');
  elTarjeta.classList.remove('visible');
  requestAnimationFrame(() => elTarjeta.classList.add('visible'));
});

btnCopiar.addEventListener('click', () => {
  window.puenteCopiar.enviar('copiar:copiar');
  btnCopiar.textContent = 'Copiado';
  btnCopiar.classList.add('hecho');
  setTimeout(() => window.puenteCopiar.enviar('copiar:cerrar'), 900);
});

document.getElementById('cerrar').addEventListener('click', () => window.puenteCopiar.enviar('copiar:cerrar'));
