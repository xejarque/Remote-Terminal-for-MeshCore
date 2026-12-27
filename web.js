const $ = (i) => document.getElementById(i);
const oscuro = matchMedia("(prefers-color-scheme: dark)");
const raiz = document.documentElement;
$("tema").onclick = () => {
  const ahora = raiz.dataset.tema || (oscuro.matches ? "dark" : "light");
  raiz.dataset.tema = ahora === "dark" ? "light" : "dark";
  try {
    localStorage.setItem("rt-web-tema", raiz.dataset.tema);
  } catch {}
};

const PIES = {
  chat: ["Los canales de las dos redes en la misma lista. Los de Meshtastic llevan la marca MT.", "Un canal Meshtastic abierto en RemoteTerm, con el filtro por red y los canales a la izquierda"],
  reach: ["La antena dice cuántos observadores oyeron lo que envías; al pulsarla se ve todo. Lo que tu radio no oyó llega marcado «from network».", "Un canal con el alcance de cada mensaje enviado y dos mensajes recuperados de la red"],
  replay: ["Replay: un mensaje saliendo de tu estación y llegando a nueve observadores.", "Animación sobre el mapa de un paquete que se propaga por los repetidores"],
  hops: ["El árbol de saltos: por qué repetidores pasó y dónde se ramificó.", "Grafo de saltos desde la estación propia hasta cada observador"],
  coverage: ["Un repetidor visto por toda la red: a quién oye, quién le oye, con qué señal y a qué distancia.", "Tabla de cobertura de un repetidor, con su mapa de enlaces"],
  live: ["Tráfico de la red en directo sobre el mapa de nodos.", "Animación del mapa de nodos con paquetes moviéndose entre repetidores"],
  raw: ["Cada paquete que oye la radio, con su camino y su señal. A la derecha, qué se está moviendo.", "Lista de paquetes en directo con estadísticas de tráfico"],
  map: ["Los nodos que has oído, por antigüedad. El borde blanco marca los repetidores.", "Mapa con relieve y los nodos oídos"],
  visualizer: ["La malla en movimiento: quién habla con quién y qué tipo de paquete viaja.", "Grafo de nodos y enlaces con paquetes en tránsito"],
};

for (const lista of document.querySelectorAll("[role=tablist]")) {
  const tabs = [...lista.children];
  const elegir = (tab) => {
    for (const t of tabs) {
      const si = t === tab;
      t.setAttribute("aria-selected", String(si));
      t.tabIndex = si ? 0 : -1;
      if (!t.dataset.i) $(t.getAttribute("aria-controls")).hidden = !si;
    }
    if (tab.dataset.i) {
      const [pie, alt] = PIES[tab.dataset.i];
      $("cap").src = `img/${tab.dataset.i}.webp`;
      $("cap").alt = alt;
      $("pie").textContent = pie;
      $("visor").setAttribute("aria-labelledby", tab.id);
    }
  };
  lista.onclick = (e) => e.target.role === "tab" && elegir(e.target);
  lista.onkeydown = (e) => {
    const paso = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!paso) return;
    const sig = tabs[(tabs.indexOf(document.activeElement) + paso + tabs.length) % tabs.length];
    elegir(sig);
    sig.focus();
  };
}

for (const boton of document.querySelectorAll(".cod button")) {
  boton.onclick = async () => {
    const pre = boton.nextElementSibling;
    try {
      await navigator.clipboard.writeText(pre.textContent);
      boton.textContent = "Copiado";
    } catch {
      getSelection().selectAllChildren(pre);
      boton.textContent = "Seleccionado";
    }
    setTimeout(() => (boton.textContent = "Copiar"), 2000);
  };
}
