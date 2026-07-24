# DJ Mix Pro Web

App web/PWA de mezcladora DJ lista para subir a GitHub Pages.

## Funciones incluidas

- Dos tornamesas: A y B.
- Carga de archivos locales con `audio/*`.
- Play/Pause, Cue, Set Cue, avance y retroceso de 10 segundos.
- Waveform visual por pista con barra de posición.
- Seek bar con tiempo transcurrido y duración.
- Volumen, ganancia, pitch, paneo, EQ Low/Mid/High y filtro independiente por tornamesa.
- Crossfader central con curva equal-power.
- Medidores VU para A, Master y B.
- Efectos globales: Echo, Reverb, Flanger, Bitcrush, Stutter y Brake.
- Control de intensidad de efectos.
- Automix automático cerca del final de una pista.
- Sincronización de pitch A/B.
- Grabación de salida maestra en WebM desde el navegador.
- Diseño responsivo para escritorio, tablet y móvil.
- Manifest + service worker para instalar como PWA.

## Cómo subir a GitHub Pages

1. Descomprime el ZIP.
2. Sube todos los archivos a un repositorio de GitHub.
3. En GitHub entra a **Settings > Pages**.
4. En **Build and deployment**, selecciona la rama donde subiste los archivos.
5. Abre la liga de GitHub Pages generada.

## Recomendación

Para que la PWA y el service worker funcionen correctamente, abre la app desde HTTPS, como GitHub Pages.
