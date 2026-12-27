# Vista de red en RemoteTerm

Tu radio oye una parte de la malla. La vista de red te enseña lo que oyó el
resto: quién recibió un paquete, por dónde llegó y qué te has perdido. Es algo
que añade este fork; el RemoteTerm original no lo tiene.

Viene **apagada**. Nada sale de tu servidor hasta que la enciendes.

![Replay de un paquete propagándose por la malla](../landing/img/replay.webp)

Las capturas usan una malla de ejemplo: los nodos y los mensajes son inventados.

## De dónde salen los datos

Vale cualquiera de las dos fuentes, o las dos a la vez.

| | Analyzer | MQTT |
|---|---|---|
| Qué es | Un servidor [CoreScope](https://github.com/Kpa-clawbot/CoreScope) alimentado por los observadores de la comunidad | Una suscripción al broker de la comunidad |
| Cuenta | No hace falta | Con permiso de lectura |
| Historial | Sí | No: solo desde que conectas |
| Recuperar mensajes, cobertura, rutas habituales y alertas | Sí | No |

### Activar el Analyzer

**Settings > Network View > Use the network analyzer.** La URL por defecto es la
de la comunidad catalana (`https://analyzer.meshcore.cat`) y puedes poner la de
cualquier otro CoreScope. En la misma pantalla se ve si responde.

### Activar MQTT

**Settings > MQTT & Automation**, en una integración *Community MQTT*, marca
**Receive network observations**. La cuenta con la que publicas suele ser de solo
escritura; en ese caso el broker tiene que darte otra de lectura, que se pone en
los campos de usuario y contraseña de la suscripción.

Lo que llega se guarda solo si es de un paquete que tu radio ha oído, enviado o
consultado, y se borra a los 7 días.

## Qué puedes hacer

### De un paquete o mensaje

El botón **Network View** aparece en las rutas de un mensaje (pulsa el indicador
de saltos, o el `✓` / `?` de los tuyos) y en el inspector de paquetes.

- **Observers:** cada recepción, con su retardo, sus saltos, el nombre de cada
  repetidor y la señal.
- **Map:** todas las rutas a la vez. Pulsa una para resaltarla.
- **Replay:** la propagación animada, en orden.
- **Hop graph:** el árbol de saltos, para ver dónde se ramifica.
- Enlaces para abrir el mismo paquete en el Analyzer.

![Árbol de saltos de un mensaje](../landing/img/hops.webp)

Los nodos sin posición conocida no salen en el mapa, así que alguna línea los
salta. Un prefijo que comparten varios repetidores se marca como ambiguo.

### De lo que envías

Junto a tus mensajes aparece una antena con el número de observadores que lo
oyeron, al lado del `✓` de los ecos de tu radio. Al pasar el ratón resume a
cuántos saltos llegó, y al pulsarla se abre el detalle completo. En un directo sin
acuse dice además hasta dónde llegó. Una antena atenuada y sin número significa que ningún
observador lo ha visto, lo que no quiere decir que no llegara: cubren solo parte de
la malla. Tu propia radio no cuenta.

Los directos se identifican con la clave privada de la radio. Si su firmware no
la exporta, no se puede saber su alcance.

![Alcance de los mensajes enviados y mensajes recuperados](../landing/img/reach.webp)

### Recuperar mensajes perdidos

En un canal, pulsa la ⓘ junto a su nombre y ve a **Recover Missed Messages**.
Elige hasta 7 días y pulsa **Recover**. Los paquetes se descifran en tu
servidor: la clave del canal no sale.

Los recuperados llevan la marca **from network** y no disparan bots,
integraciones ni notificaciones. Si tu radio recibe el mismo mensaje en los cinco
minutos siguientes, se tratan como recibidos.

### Repetidores, contactos y mapa

- **Network Coverage**, en el panel de un repetidor: a quién oye, quién le oye,
  enlaces en los dos sentidos, señal y distancia.
- **Common Routes in the Network**, en la ficha de un contacto. **Use this route**
  rellena el formulario de ruta; no la aplica.
- **Network traffic**, en Node Map: lo que se mueve ahora por toda la malla.

![Cobertura de un repetidor](../landing/img/coverage.webp)

![Tráfico de la red en directo sobre el mapa](../landing/img/live.webp)

### Alertas

En **Settings > Network View > Node Silence Alerts** eliges un repetidor o una
sala y cuántas horas de silencio toleras. Si ningún observador lo oye en ese
tiempo, avisa por Apprise y Web Push, y avisa otra vez cuando vuelve. Si el que
no responde es el Analyzer, no se da el nodo por caído.

## Privacidad

Consultar un paquete le dice a quien gestiona el Analyzer que te interesa. Con la
vista encendida, **los mensajes que envías se consultan solos al aparecer en
pantalla, los directos incluidos**, además de lo que abras.

No se envían el texto de los mensajes ni las claves de cifrado. La clave pública
de un nodo sí, cuando pides su cobertura, sus rutas o una alerta.

Con solo MQTT no se consulta nada: los datos llegan y se filtran en tu servidor.

## Probado y sin probar

Contra un Analyzer real se han probado la recuperación de mensajes, el panel de
paquete, los ajustes y el tráfico en directo. **Sin probar:** el alcance de
mensajes enviados desde una radio, la suscripción contra un broker real y la
entrega de las alertas.

## Para integrar

La API está bajo `/api/network/` (`settings`, `status`, `messages/{id}`,
`reach`, `channels/{key}/backfill`, `nodes/{pubkey}/coverage`…). Los
detalles, en `/docs` de tu servidor.
