# Benchmarks: baileys, zapo y pawsocket

Comparación de tres librerías de WhatsApp Web en cuatro entornos: Node (sin Bun), Bun, Bun JIT y Bun AOT. Medido el 2026-12-22 con Bun 1.5.0.

> [!NOTE]
> **Posible conflicto de interés:** este documento vive en el repositorio de pawsocket, una de las librerías comparadas. Por eso incluye las pruebas que pawsocket no gana, sus limitaciones, los datos por proceso y todo el código para repetirlo.

## Resumen

- **Ninguna librería gana en todo.** En la mayoría de las pruebas los rangos se solapan y el resultado es un empate.
- **pawsocket** es la más rápida en generar claves, firmar, verificar y cifrar para grupos. También es la que arranca antes y usa menos memoria al cargar. No funciona en Node. En el envío a 50 dispositivos empata en tiempo con zapo, pero gasta más CPU en Bun y en AOT.
- **zapo** sin acelerador tiene la mejor mediana en la conversación 1:1 en todos los entornos; en Bun y Bun JIT los rangos no se solapan, aunque la ventaja es pequeña. Esa misma variante es la más lenta al firmar y al cifrar para grupos.
- **baileys** es la más rápida generando claves en Node, donde pawsocket no compite. Es la más lenta codificando nodos y cifrando para 50 dispositivos en todos los entornos.
- **AOT mejora sobre todo el arranque y la memoria**, en las tres librerías. No acelera todo: codificar protobuf fue más lento con AOT que con Bun normal en las tres.
- **El ruido de la máquina es alto.** No saques conclusiones de diferencias pequeñas (ver [Ruido](#ruido-de-la-medición)).

## Qué se comparó

| Librería | Versión | Criptografía Signal |
|---|---|---|
| [baileys](https://github.com/WhiskeySockets/Baileys) | 7.2.4 | Rust compilado a WASM (`baileys-core`) |
| [zapo](https://github.com/vinikjkkj/zapo) (`zapo-js`) | 1.14.0 | JavaScript y `node:crypto` |
| zapo + native (WASM) | 1.14.0 + `@zapo-js/native` 0.1.0 | Curvas en Rust compilado a WASM |
| [pawsocket](https://github.com/Skidy89/pawsocket) | 0.0.1 (commit `d6f65e7`) | Rust nativo vía napi (`@skidy89/signal-protocol` 0.0.6) |

zapo aparece dos veces porque su acelerador es opcional: su README lo documenta, pero no se instala solo. Medir solo una de las dos variantes sería injusto.

| Entorno | Qué significa aquí |
|---|---|
| **Node (sin Bun)** | `node archivo.mjs`, Node 22.24.0 |
| **Bun** | `bun archivo.mjs` |
| **Bun JIT** | Ejecutable de `bun compile --no-aot`: código empaquetado que se compila al ejecutarse |
| **Bun AOT** | Ejecutable de `bun compile`: código máquina generado antes de ejecutarse |

`bun archivo.mjs` también usa JIT. La columna "Bun JIT" existe para comparar AOT con un ejecutable empaquetado de la misma forma. AOT es experimental en Bun 1.5.0.

**Máquina:** VM en la nube (KVM), Intel Xeon a 2.80 GHz, 4 vCPU, 16 GB de RAM, Linux 6.18 x64.

### Compatibilidad

| Librería | Node | Bun | Bun JIT | Bun AOT |
|---|---|---|---|---|
| baileys | Sí | Sí | Con ajustes ¹ | Sí |
| zapo | Sí | Sí | Sí | Sí |
| zapo + native | Sí | Sí | Con ajustes ² | Sí |
| pawsocket | **No** ³ | Sí | Sí | Sí |

1. Hay que marcar `better-sqlite3` (opcional) como externo e incluir la carpeta `wasm` de `baileys-core` con `--asset`. Sin eso no compila o falla al arrancar.
2. Lee el WASM desde `node_modules` en disco. Si el ejecutable se mueve a otro sitio, vuelve a la versión JavaScript sin avisar. Aquí se midió con `node_modules` presente, es decir, con WASM activo.
3. Importa `bun` y `bun:sqlite`, y se publica como TypeScript. Declara `bun >= 1.5.0`, así que es una decisión de diseño. Se muestra como N/A, no como cero.

## Cómo se midió

- **Mismas entradas para todas.** Los bytes de nodos, protobuf, AES-GCM y HKDF salen idénticos en las tres librerías, y el arnés comprueba cada ida y vuelta antes de medir.
- **Cada librería usa su propia API**, con el almacén de claves en memoria. En el envío a 50 dispositivos cada una sigue su camino habitual: baileys lanza 50 cifrados con `Promise.all`; zapo y pawsocket usan su función por lotes.
- **Los 50 dispositivos nunca responden**, así que esa prueba mide mensajes de primer contacto (`pkmsg`) en las tres.
- **En pawsocket se desactivó la reposición de claves** (`prekeys.topUp`), porque consulta al servidor y aquí no hay ninguno.
- **5 procesos por combinación**, en orden aleatorio y de uno en uno. Cada operación tiene al menos 400 ms de calentamiento y 10 muestras de unos 25 ms.
- **Arranque:** 20 procesos por combinación, tras una ronda descartada. Mide el tiempo total del proceso que importa la librería y termina.
- Se ejecutaron 455 procesos y ninguno falló.

### Cómo leer las tablas

Cada celda es `mediana [mínimo–máximo]` entre procesos. **Menos es mejor** en todas las tablas.

La marca ✔ indica una ventaja clara: el peor proceso de esa librería superó al mejor de la segunda. Sin ✔, hay que tratarlo como empate aunque las medianas difieran. Las columnas se comparan por separado.

### Ruido de la medición

En las pruebas de nodos, protobuf y simétricas, las dos variantes de zapo ejecutan exactamente el mismo código, así que deberían dar lo mismo. En esas 36 comparaciones, sus medianas difirieron un **20 %** en el caso típico y un **71 %** en el peor. Esa es la precisión real de este entorno.

Un ✔ con una ventaja menor que eso es una señal débil. Es el caso de zapo en la conversación 1:1 y de pawsocket en X25519 con Bun.

## Resultados

### Arranque (ms)

Un script vacío sirve de referencia: es el coste del entorno sin ninguna librería.

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| _(script vacío)_ | 36.6 [30.8–74.6] | 7.98 [6.24–10.0] | 7.14 [5.40–8.99] | 7.16 [5.42–8.89] |
| baileys | 376 [335–473] | 335 [266–445] | 200 [172–280] | 48.1 [33.8–56.0] |
| zapo | 429 [364–542] | 286 [239–446] | 237 [190–321] | 40.9 [33.5–51.0] |
| zapo + native (WASM) | 412 [364–622] | 284 [247–422] | 226 [188–309] | 40.6 [34.4–59.6] |
| pawsocket | N/A | **102 [93.0–178]** ✔ | **82.8 [64.3–114]** ✔ | **19.0 [14.6–24.3]** ✔ |

### Memoria

**RSS tras importar la librería (MB)**

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| _(script vacío)_ | 36.6 [36.5–36.6] | 12.4 [12.3–12.5] | 11.3 [11.2–11.3] | 16.7 [16.6–16.9] |
| baileys | 105 [104–108] | 82.9 [80.3–84.6] | 72.1 [71.0–73.4] | 51.5 [51.0–51.9] |
| zapo | 95.0 [91.8–99.1] | 72.0 [70.9–72.8] | 62.7 [62.4–63.1] | 49.0 [48.7–53.3] |
| zapo + native (WASM) | 96.4 [92.0–100] | 72.7 [72.3–73.5] | 65.3 [64.9–65.6] | 50.8 [50.5–51.2] |
| pawsocket | N/A | **50.0 [49.3–50.8]** ✔ | **47.2 [46.8–47.7]** ✔ | **39.8 [39.7–39.9]** ✔ |

**Pico de RSS durante todas las pruebas (MB)**

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 210 [206–221] | 181 [176–182] | 163 [156–171] | 87.8 [86.6–88.2] |
| zapo | 207 [205–211] | 159 [145–163] | 157 [139–161] | 73.9 [69.6–75.6] |
| zapo + native (WASM) | 211 [210–212] | 163 [158–166] | 162 [157–166] | 79.8 [77.9–82.1] |
| pawsocket | N/A | **133 [132–136]** ✔ | **130 [126–133]** ✔ | 69.3 [65.0–71.3] |

### Cifrado Signal (µs por operación)

**1:1, ida y vuelta: A cifra, B descifra, B cifra, A descifra** (`signal.pingpong`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 1732 [1438–2304] | 2170 [1379–2442] | 1809 [1509–3465] | 2642 [1472–3030] |
| zapo | 1065 [951–1961] | **1032 [951–1123]** ✔ | **952 [680–1126]** ✔ | 1015 [890–1319] |
| zapo + native (WASM) | 1637 [1142–2014] | 1611 [1238–1863] | 1748 [1333–2073] | 1446 [1124–1893] |
| pawsocket | N/A | 1466 [1175–1633] | 1365 [1221–1530] | 1142 [985–1371] |

**Un mensaje cifrado para 50 dispositivos** (`signal.fanout50`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 12020 [7972–14546] | 6845 [5870–9110] | 8120 [5173–13138] | 10660 [7108–13219] |
| zapo | 1815 [1478–2626] | 1452 [1057–1662] | 978 [917–1433] | 1382 [873–1768] |
| zapo + native (WASM) | 2821 [1544–2852] | 1259 [865–1810] | 1092 [1006–1599] | 1032 [898–1449] |
| pawsocket | N/A | 1278 [1204–1417] | 1264 [1078–1579] | 1283 [1176–1361] |

**Grupo: cifrar** (`group.encrypt`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 357 [224–543] | 248 [199–438] | 362 [227–510] | 459 [322–515] |
| zapo | 1025 [815–1215] | 2049 [1569–2482] | 1662 [1642–2002] | 1013 [957–1281] |
| zapo + native (WASM) | 173 [143–292] | 231 [156–328] | 196 [143–255] | 180 [151–247] |
| pawsocket | N/A | **73.0 [60.8–99.0]** ✔ | **59.7 [57.3–106]** ✔ | **85.7 [60.5–98.3]** ✔ |

**Grupo: descifrar** (`group.decrypt`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 368 [229–530] | 545 [254–586] | 263 [240–287] | 514 [328–658] |
| zapo | 533 [518–649] | 416 [356–460] | 392 [356–447] | 340 [246–424] |
| zapo + native (WASM) | 401 [256–614] | 387 [295–654] | 472 [270–681] | 307 [268–504] |
| pawsocket | N/A | 272 [197–375] | 227 [192–315] | 255 [224–357] |

baileys solo cifra en la prueba de grupo; zapo y pawsocket también generan el mensaje de distribución de clave en cada llamada, porque así funciona su API. Esa prueba favorece ligeramente a baileys.

#### Tiempo de CPU (µs por operación)

pawsocket ejecuta parte del trabajo en otros hilos, así que su tiempo de reloj puede ser menor que la CPU que gasta. Con muchas sesiones a la vez, la CPU importa más.

**1:1, ida y vuelta, CPU** (`signal.pingpong`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 2375 [1702–2678] | 2652 [1640–2785] | 2359 [2000–3899] | 2653 [1465–3032] |
| zapo | 1008 [901–1990] | 1142 [1033–1239] | 1060 [714–1225] | 1041 [877–1310] |
| zapo + native (WASM) | 1583 [1119–1996] | 1660 [1393–1829] | 1684 [1277–2127] | 1361 [1096–1792] |
| pawsocket | N/A | 1297 [1123–1385] | 1282 [1072–1370] | 1019 [891–1229] |

**50 dispositivos, CPU** (`signal.fanout50`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 16335 [9396–17314] | 9545 [7810–13079] | 10481 [7941–19547] | 10819 [7563–13210] |
| zapo | 1763 [1441–2627] | 1667 [1284–2031] | 1109 [1039–1538] | 1386 [881–1768] |
| zapo + native (WASM) | 2823 [1538–2853] | 1468 [1005–1967] | 1302 [1146–2468] | 1024 [891–1449] |
| pawsocket | N/A | 2267 [2148–2299] | 2186 [1835–2546] | 2213 [1981–2338] |

### Curvas (µs por operación)

**Generar par de claves** (`curve.keygen`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | **70.8 [47.2–107]** ✔ | 83.9 [58.3–101] | 92.3 [60.8–149] | 70.5 [69.3–163] |
| zapo | 183 [123–199] | 93.7 [91.3–113] | 90.0 [71.9–95.9] | 96.6 [87.5–106] |
| zapo + native (WASM) | 166 [153–192] | 90.8 [86.4–99.7] | 93.7 [78.7–107] | 95.8 [88.7–108] |
| pawsocket | N/A | **31.7 [21.0–39.1]** ✔ | **32.9 [21.9–48.5]** ✔ | **36.6 [21.5–49.3]** ✔ |

**Acuerdo X25519** (`curve.ecdh`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 168 [124–229] | 188 [161–283] | 252 [165–392] | 294 [166–375] |
| zapo | **45.0 [37.5–76.4]** ✔ | 125 [122–162] | 121 [102–135] | 126 [123–157] |
| zapo + native (WASM) | 158 [141–197] | 271 [215–452] | 303 [181–332] | 221 [173–345] |
| pawsocket | N/A | **76.7 [62.3–112]** ✔ | 111 [52.3–139] | 98.8 [57.8–125] |

**Firmar (XEdDSA)** (`curve.sign`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 99.1 [95.0–176] | 157 [120–208] | 186 [138–304] | 282 [144–354] |
| zapo | 906 [739–1059] | 1939 [1617–1984] | 1803 [1570–1931] | 1078 [1048–1134] |
| zapo + native (WASM) | 129 [110–172] | 223 [125–290] | 194 [119–230] | 224 [120–278] |
| pawsocket | N/A | **48.6 [39.0–79.1]** ✔ | **77.9 [40.1–98.8]** ✔ | **68.7 [67.7–93.0]** ✔ |

**Verificar firma** (`curve.verify`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 150 [146–221] | 193 [186–325] | 292 [190–443] | 239 [193–455] |
| zapo | 392 [344–475] | 346 [301–398] | 318 [309–389] | 313 [259–334] |
| zapo + native (WASM) | 244 [212–477] | 406 [253–591] | 310 [257–480] | 465 [246–534] |
| pawsocket | N/A | **71.6 [63.4–93.1]** ✔ | **85.4 [60.8–98.5]** ✔ | **97.8 [85.6–136]** ✔ |

### Nodos binarios (µs por operación)

**Codificar, nodo pequeño (un mensaje)** (`node.encode.small`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 10.5 [8.31–12.6] | 13.2 [13.0–22.7] | 18.3 [12.7–23.3] | 6.91 [5.84–13.7] |
| zapo | 2.92 [2.38–4.82] | 1.06 [0.93–1.74] | 1.87 [0.98–2.08] | 1.78 [1.45–3.50] |
| zapo + native (WASM) | 2.19 [2.13–2.81] | 1.08 [1.01–2.36] | 1.17 [0.92–1.70] | 1.68 [1.42–2.76] |
| pawsocket | N/A | 2.21 [1.34–2.43] | 1.39 [1.31–3.01] | 1.42 [1.30–2.46] |

**Decodificar, nodo pequeño** (`node.decode.small`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 4.22 [2.88–4.42] | 2.25 [1.92–3.31] | 2.94 [2.11–3.31] | 1.62 [0.89–1.93] |
| zapo | 1.43 [1.21–2.33] | 1.64 [1.29–2.20] | 1.40 [1.17–2.60] | 1.49 [1.41–1.83] |
| zapo + native (WASM) | 1.19 [1.14–2.17] | 1.39 [1.30–2.06] | 1.63 [1.19–2.61] | 1.49 [1.32–2.67] |
| pawsocket | N/A | 1.69 [1.58–3.80] | 1.83 [1.60–3.09] | 1.81 [1.63–3.29] |

**Codificar, nodo grande (256 participantes)** (`node.encode.large`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 2681 [1950–3489] | 3862 [1931–4407] | 3340 [2170–5257] | 982 [830–1998] |
| zapo | 238 [199–273] | 215 [142–291] | 151 [131–204] | 225 [198–336] |
| zapo + native (WASM) | 297 [199–404] | 135 [127–210] | 130 [124–279] | 218 [172–339] |
| pawsocket | N/A | 312 [242–489] | 276 [214–428] | 204 [200–392] |

**Decodificar, nodo grande** (`node.decode.large`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 500 [491–676] | 413 [354–579] | 419 [315–541] | 133 [112–261] |
| zapo | 236 [165–305] | 181 [172–302] | 285 [173–341] | 244 [206–395] |
| zapo + native (WASM) | 214 [159–270] | 162 [157–237] | 278 [151–337] | 351 [188–394] |
| pawsocket | N/A | 392 [251–424] | 301 [257–430] | 236 [216–411] |

### Protobuf (µs por operación)

**Codificar `Message`** (`proto.encode`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 2.61 [1.92–4.33] | 2.10 [1.67–2.44] | 2.42 [1.38–2.76] | 5.56 [3.91–6.96] |
| zapo | 2.08 [1.91–3.82] | 1.74 [1.64–2.48] | 2.49 [1.61–3.09] | 3.92 [3.13–5.37] |
| zapo + native (WASM) | 3.18 [2.00–3.58] | 2.49 [1.53–3.04] | 1.76 [1.58–2.44] | 4.65 [3.17–6.60] |
| pawsocket | N/A | 2.48 [2.24–2.77] | 2.67 [1.60–2.92] | 5.57 [4.85–7.53] |

**Decodificar `Message`** (`proto.decode`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 1.08 [0.97–2.20] | 1.82 [1.25–1.95] | 1.74 [1.23–1.97] | 2.04 [1.78–3.85] |
| zapo | 1.05 [0.96–1.80] | 1.30 [1.21–1.96] | 1.90 [1.38–2.58] | 3.35 [2.90–3.38] |
| zapo + native (WASM) | 1.34 [1.05–1.70] | 1.29 [1.10–1.96] | 1.20 [1.18–2.00] | 3.09 [2.22–4.22] |
| pawsocket | N/A | 2.80 [1.72–3.16] | 2.04 [1.68–3.99] | 2.26 [1.86–5.06] |

### Criptografía simétrica (µs por operación)

Las tres delegan en la criptografía del entorno. Estas tablas comparan Node con Bun más que a las librerías entre sí.

**AES-256-GCM, cifrar 1 KiB** (`sym.gcm.encrypt1k`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 6.52 [4.90–12.3] | 2.15 [1.86–2.91] | 2.14 [1.85–3.94] | 2.17 [1.80–4.10] |
| zapo | 12.3 [4.53–14.5] | 2.95 [2.06–3.92] | 2.12 [1.95–3.74] | 3.36 [2.38–3.49] |
| zapo + native (WASM) | 9.07 [5.05–14.0] | 2.23 [1.92–3.09] | 3.07 [2.19–3.78] | 3.21 [1.98–4.24] |
| pawsocket | N/A | 2.72 [2.20–3.26] | 2.90 [2.21–3.23] | 3.36 [2.86–4.50] |

**AES-256-GCM, descifrar 1 KiB** (`sym.gcm.decrypt1k`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 6.36 [4.47–10.1] | 2.67 [2.12–4.36] | 2.58 [2.01–4.43] | 2.95 [1.96–4.60] |
| zapo | 3.74 [3.33–7.36] | 2.29 [1.89–3.80] | 2.81 [1.79–3.91] | 3.36 [2.15–3.64] |
| zapo + native (WASM) | 5.48 [3.50–7.21] | 2.95 [2.05–3.96] | 3.23 [2.78–4.55] | 1.96 [1.82–4.09] |
| pawsocket | N/A | 2.83 [1.69–2.90] | 2.81 [1.74–3.04] | 3.10 [2.04–4.12] |

**HKDF-SHA256, 112 bytes** (`sym.hkdf112`)

| Librería | Node (sin Bun) | Bun | Bun JIT | Bun AOT |
|---|--:|--:|--:|--:|
| baileys | 5.92 [4.96–10.5] | 5.85 [5.13–12.6] | 9.43 [5.73–13.1] | 8.58 [7.37–19.8] |
| zapo | 9.83 [9.76–21.7] | 5.42 [3.97–8.17] | 6.47 [5.86–8.56] | 5.19 [3.89–8.44] |
| zapo + native (WASM) | 11.9 [9.59–16.0] | 6.08 [4.62–8.23] | 6.43 [3.86–8.48] | 3.92 [3.67–7.86] |
| pawsocket | N/A | 4.21 [3.93–6.96] | 6.53 [4.67–8.48] | 7.35 [6.87–9.07] |

### Tamaño del ejecutable (MB)

Incluye el arnés de pruebas. Un ejecutable vacío pesa 161 MB en JIT y 71 MB en AOT.

| Librería | Bun JIT | Bun AOT |
|---|--:|--:|
| baileys | 170 | 116 |
| zapo | 167 | 107 |
| pawsocket | 196 | 123 |

pawsocket es la más pesada en ambos casos. El ejecutable JIT de zapo no lleva dentro su acelerador WASM.

## Qué cambia con cada entorno

Solo se listan diferencias cuyos rangos no se solapan.

- **AOT frente a Bun:** arranque entre 5 y 7 veces más rápido y menor pico de memoria en las tres. baileys decodifica nodos grandes unas 3 veces más rápido. zapo sin acelerador firma y cifra para grupos cerca de 2 veces más rápido.
- **AOT pierde** al codificar protobuf, entre 1,9 y 2,7 veces más lento en las tres. También al decodificarlo en zapo, unas 2,5 veces.
- **Bun frente a Node:** AES-GCM al cifrar es entre 3 y 4 veces más rápido, y zapo genera claves en la mitad de tiempo.
- **Bun pierde** frente a Node en zapo al calcular X25519 y, sin acelerador, al firmar y cifrar para grupos: tarda entre 1,7 y 2,8 veces más.

## Qué no dice este benchmark

- **No hay red ni servidores de WhatsApp.** No mide la entrega de mensajes, la reconexión ni la estabilidad. En uso real la latencia de red es de milisegundos y suele pesar más que casi todo lo medido aquí.
- **No mide bases de datos**, multimedia, sincronización de historial ni muchas sesiones simultáneas.
- **No compara funciones ni madurez.** pawsocket se declara en desarrollo (0.0.1); baileys y zapo son versiones estables.
- **Es una sola máquina virtual x64**, con ruido alto. En otro procesador o en ARM el orden puede cambiar.
- **Solo se probó Node 22.24.0.** Otras versiones pueden dar otros resultados.

## Reproducir

Guarda los archivos de abajo en una carpeta vacía, con Node 22 y Bun 1.5.0 instalados. `skidy89-pawsocket-0.0.1.tgz` se obtiene con `npm pack` en este repositorio.

```bash
npm init -y
npm i baileys@7.2.4 zapo-js@1.14.0 @zapo-js/native@0.1.0 ./skidy89-pawsocket-0.0.1.tgz
echo 'console.log(process.memoryUsage().rss,"empty"); process.exit(0)' > empty.mjs
cp -r node_modules/baileys-core/dist/wasm ./wasm
mkdir -p out

for l in empty zapo pawsocket; do
  bun compile --no-aot ./$l.mjs --outfile out/$l-jit
  bun compile ./$l.mjs --outfile out/$l-aot
done
bun compile --no-aot --external better-sqlite3 --asset wasm ./baileys.mjs --outfile out/baileys-jit
bun compile --external better-sqlite3 ./baileys.mjs --outfile out/baileys-aot

BUN=$(which bun) node runner.mjs resultados.jsonl   # unos 17 minutos
node report.mjs resultados.jsonl
```

<details><summary><code>common.mjs</code></summary>

```js
// Shared inputs + runner. Knows nothing about any library.
import { createHash } from "node:crypto";
const seq = (n, s = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + s) & 255);
const now = () => performance.now();

export const nodes = {
  small: { tag: "message", attrs: { id: "3EB0A1B2C3D4E5F60718", to: "5215512345678@s.whatsapp.net", type: "text", t: "1766361600" },
    content: [{ tag: "enc", attrs: { v: "2", type: "msg" }, content: seq(180) }] },
  large: { tag: "iq", attrs: { id: "12345.67-8", to: "120363041234567890@g.us", type: "set", xmlns: "w:g2" },
    content: [{ tag: "participants", attrs: {}, content: Array.from({ length: 256 }, (_, i) => ({
      tag: "to", attrs: { jid: `52155${10000000 + i * 7919}:${(i % 9) + 1}@s.whatsapp.net` },
      content: [{ tag: "enc", attrs: { v: "2", type: "msg" }, content: seq(120, i) }] })) }] },
};
export const text = "Hola, esto es un mensaje de prueba con acentos y emoji 🐾. ".repeat(4);
export const message = { extendedTextMessage: { text, contextInfo: {
  stanzaId: "3EB0A1B2C3D4E5F60718", participant: "5215512345678@s.whatsapp.net",
  quotedMessage: { conversation: "mensaje citado" }, mentionedJid: ["5215512345678@s.whatsapp.net", "5215587654321@s.whatsapp.net"] } } };

const hex = (b) => Buffer.from(b).toString("hex");
const same = (a, b, what) => { if (hex(a) !== hex(b)) throw new Error("mismatch: " + what); };
const canon = (n) => JSON.stringify([n.tag, Object.entries(n.attrs).sort(),
  n.content instanceof Uint8Array ? hex(n.content) : Array.isArray(n.content) ? n.content.map(canon) : n.content ?? null]);
const digest = (b) => createHash("sha256").update(b).digest("hex").slice(0, 16);

export async function run(a, meta) {
  const quick = process.env.QUICK === "1";
  const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
  const WARM = quick ? 20 : 400, SAMPLES = quick ? 3 : 10, TARGET = quick ? 2 : 25; // ms
  const results = {}, checks = {};
  // fn(n) runs n sequential operations; prep(n), when given, is not timed.
  const bench = async (name, fn, prep) => {
    if (only && !only.test(name)) return;
    try {
      let n = 1;
      const timed = async (n) => {
        const arg = prep ? await prep(n) : undefined;
        const c = process.cpuUsage(), t = now();
        await fn(n, arg);
        const wall = now() - t, d = process.cpuUsage(c);
        return [wall, (d.user + d.system) / 1000];
      };
      const end = now() + WARM;
      let last = 0;
      do { [last] = await timed(n); if (last < TARGET) n = Math.max(n + 1, Math.min(n * 4, Math.ceil(n * TARGET / Math.max(last, 0.01)))); if (prep) n = Math.min(n, 4000); } while (now() < end);
      n = Math.max(1, Math.round(n * TARGET / Math.max(last, 0.01))); if (prep) n = Math.min(n, 4000);
      const wall = [], cpu = [];
      for (let i = 0; i < SAMPLES; i++) { const [w, c] = await timed(n); wall.push(w / n * 1000); cpu.push(c / n * 1000); }
      results[name] = { n, us: wall, cpuUs: cpu };
    } catch (e) { results[name] = { error: String(e?.message ?? e).slice(0, 300) }; }
  };
  let sink = 0;
  // sync-or-async: only awaits when the library itself returns a promise
  const loop = (f) => async (n) => { for (let i = 0; i < n; i++) { let r = f(i); if (r instanceof Promise) r = await r; sink += r === true ? 1 : r?.length ?? 1; } };

  // 1. binary nodes. Everyone decodes the same bytes (their own must match: see checks)
  for (const k of ["small", "large"]) {
    const bytes = a.encodeNode(nodes[k]);
    checks["node." + k] = digest(bytes);
    if (canon(await a.decodeNode(bytes)) !== canon(nodes[k])) throw new Error("node roundtrip " + k);
    await bench(`node.encode.${k}`, loop(() => a.encodeNode(nodes[k])));
    await bench(`node.decode.${k}`, loop(() => a.decodeNode(bytes)));
  }
  // 2. protobuf
  const pb = a.encodeProto(message); checks.proto = digest(pb);
  if (a.decodeProto(pb).extendedTextMessage.text !== text) throw new Error("proto roundtrip");
  await bench("proto.encode", loop(() => a.encodeProto(message)));
  await bench("proto.decode", loop(() => a.decodeProto(pb)));
  // 3. curve
  const k1 = await a.keyPair(), k2 = await a.keyPair(), msg = seq(200);
  same(await a.shared(k1.priv, k2.pub), await a.shared(k2.priv, k1.pub), "ecdh");
  const sig = await a.sign(k1.priv, msg);
  if (await a.verify(k1.pub, msg, sig) !== true) throw new Error("verify");
  if (await a.verify(k2.pub, msg, sig) !== false) throw new Error("verify accepts a bad key");
  await bench("curve.keygen", loop(() => a.keyPair().then?.((k) => k.pub) ?? 1));
  await bench("curve.ecdh", loop(() => a.shared(k1.priv, k2.pub)));
  await bench("curve.sign", loop(() => a.sign(k1.priv, msg)));
  await bench("curve.verify", loop(() => a.verify(k1.pub, msg, sig)));
  // 4. symmetric (1 KiB)
  const key = seq(32), iv = seq(12), aad = seq(32, 9), plain = seq(1024);
  const ct = a.gcmEncrypt(key, iv, plain, aad); checks.gcm = digest(ct); same(a.gcmDecrypt(key, iv, ct, aad), plain, "gcm");
  checks.hkdf = digest(a.hkdf(key, 112, "WhatsApp Image Keys"));
  await bench("sym.gcm.encrypt1k", loop(() => a.gcmEncrypt(key, iv, plain, aad)));
  await bench("sym.gcm.decrypt1k", loop(() => a.gcmDecrypt(key, iv, ct, aad)));
  await bench("sym.hkdf112", loop(() => a.hkdf(key, 112, "WhatsApp Image Keys")));
  // 5. Signal: 1:1 ping-pong. One op = A enc, B dec, B enc, A dec (two DH ratchet steps)
  const pad = seq(256);
  const s = await a.signal(50);
  const pong = async (n) => { for (let i = 0; i < n; i++) {
    const m = await s.encrypt("A", "B", pad); sink += (await s.decrypt("B", "A", m)).length;
    const r = await s.encrypt("B", "A", pad); sink += (await s.decrypt("A", "B", r)).length; } };
  { const m = await s.encrypt("A", "B", pad); if (m.type !== "pkmsg") throw new Error("first message must be pkmsg");
    same(await s.decrypt("B", "A", m), pad, "signal"); await pong(2);
    const m2 = await s.encrypt("A", "B", pad); if (m2.type !== "msg") throw new Error("session must be established");
    same(await s.decrypt("B", "A", m2), pad, "signal 2"); checks.signalType = m2.type; checks.signalLen = m2.ciphertext.length; }
  await bench("signal.pingpong", pong);
  // 6. fan-out: the same plaintext to 50 devices the way the library itself does it
  { const out = await s.fanout(pad); if (out.length !== 50 || out.some((x) => !x.ciphertext?.length)) throw new Error("fanout"); }
  await bench("signal.fanout50", async (n) => { for (let i = 0; i < n; i++) sink += (await s.fanout(pad)).length; });
  // 7. groups
  { const c = await s.groupEncrypt(pad); same(await s.groupDecrypt(c), pad, "group"); checks.groupLen = c.length; }
  await bench("group.encrypt", async (n) => { for (let i = 0; i < n; i++) sink += (await s.groupEncrypt(pad)).length; });
  // drains whatever group.encrypt advanced is impossible (25k jump limit), so decrypt uses a fresh group
  const g = await a.signal(0);
  await bench("group.decrypt", async (n, cts) => { for (const c of cts) sink += (await g.groupDecrypt(c)).length; },
    async (n) => { const o = []; for (let i = 0; i < n; i++) o.push(await g.groupEncrypt(pad)); return o; });
  const mem = process.memoryUsage();
  const out = { meta: { ...meta, runtime: process.versions.bun ? "bun " + process.versions.bun : "node " + process.versions.node }, checks, results,
    rssMB: mem.rss / 2 ** 20, maxRssMB: process.resourceUsage().maxRSS / 1024, sink };
  process.stdout.write(JSON.stringify(out) + "\n", () => process.exit(0));
}
```

</details>

<details><summary><code>baileys.mjs</code></summary>

```js
import { encodeBinaryNode, decodeBinaryNode, proto, Curve, aesEncryptGCM, aesDecryptGCM, hkdf, initAuthCreds, addTransactionCapability, generateSignalPubKey, makeCacheableSignalKeyStore } from "baileys";
import { makeLibSignalRepository } from "baileys/lib/Signal/libsignal.js";
import { run } from "./common.mjs";
if (process.env.STARTUP) { console.log(process.memoryUsage().rss, typeof Curve.sign); process.exit(0); }
const log = { level: "silent", child: () => log, trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} };
const party = () => {
  const m = new Map();
  const store = {
    async get(type, ids) { const o = {}; for (const id of ids) { const v = m.get(type + ":" + id); if (v !== undefined) o[id] = v; } return o; },
    async set(d) { for (const t in d) for (const id in d[t]) { const v = d[t][id]; if (v == null) m.delete(t + ":" + id); else m.set(t + ":" + id, v); } },
  };
  const creds = initAuthCreds();
  const keys = addTransactionCapability(store, log, { maxCommitRetries: 1, delayBetweenTriesMs: 1 });
  return { creds, keys, repo: makeLibSignalRepository({ creds, keys }, log) };
};
const bundle = async (p) => {
  const pre = Curve.generateKeyPair(); await p.keys.set({ "pre-key": { 1: pre } });
  return { registrationId: p.creds.registrationId, identityKey: generateSignalPubKey(p.creds.signedIdentityKey.public),
    preKey: { keyId: 1, publicKey: generateSignalPubKey(pre.public) },
    signedPreKey: { keyId: p.creds.signedPreKey.keyId, publicKey: generateSignalPubKey(p.creds.signedPreKey.keyPair.public), signature: p.creds.signedPreKey.signature } };
};
const J = { A: "5215500000001@s.whatsapp.net", B: "5215500000002@s.whatsapp.net" }, G = "120363041234567890@g.us";
run({
  encodeNode: (n) => encodeBinaryNode(n), decodeNode: (b) => decodeBinaryNode(b),
  encodeProto: (m) => proto.Message.encode(m).finish(), decodeProto: (b) => proto.Message.decode(b),
  keyPair: () => { const k = Curve.generateKeyPair(); return { pub: k.public, priv: k.private }; },
  shared: (a, b) => Curve.sharedKey(a, b), sign: (k, m) => Curve.sign(k, m), verify: (k, m, s) => Curve.verify(k, m, s),
  gcmEncrypt: (k, iv, p, aad) => aesEncryptGCM(p, k, iv, aad), gcmDecrypt: (k, iv, c, aad) => aesDecryptGCM(c, k, iv, aad),
  hkdf: (k, n, info) => hkdf(k, n, { info }),
  async signal(devices) {
    const P = { A: party(), B: party() };
    await P.A.repo.injectE2ESession({ jid: J.B, session: await bundle(P.B) });
    const jids = [];
    for (let i = 0; i < devices; i++) { const p = party(), jid = `52156${10000000 + i}:1@s.whatsapp.net`; jids.push(jid); await P.A.repo.injectE2ESession({ jid, session: await bundle(p) }); }
    const skdm = await P.A.repo.getSenderKeyDistributionMessage({ group: G, meId: J.A });
    await P.B.repo.processSenderKeyDistributionMessage({ authorJid: J.A, item: { groupId: G, axolotlSenderKeyDistributionMessage: skdm } });
    return {
      encrypt: (f, t, data) => P[f].repo.encryptMessage({ jid: J[t], data }),
      decrypt: (me, f, m) => P[me].repo.decryptMessage({ jid: J[f], type: m.type, ciphertext: m.ciphertext }),
      fanout: (data) => Promise.all(jids.map((jid) => P.A.repo.encryptMessage({ jid, data }))),
      groupEncrypt: async (data) => (await P.A.repo.encryptGroupMessage({ group: G, meId: J.A, data })).ciphertext,
      groupDecrypt: (msg) => P.B.repo.decryptGroupMessage({ group: G, authorJid: J.A, msg }),
    };
  },
}, { lib: "baileys" });
```

</details>

<details><summary><code>zapo.mjs</code></summary>

```js
import { encodeBinaryNodeStanza, decodeBinaryNodeStanza } from "zapo-js/transport";
import { proto } from "zapo-js/proto";
import { X25519, xeddsaSign, xeddsaVerify, aesGcmEncrypt, aesGcmDecrypt, hkdf, toSerializedPubKey } from "zapo-js/crypto";
import { SignalProtocol, SenderKeyManager, generateRegistrationInfo, generatePreKeyPair, generateSignedPreKey } from "zapo-js/signal";
import { WaSignalMemoryStore, WaPreKeyMemoryStore, WaSessionMemoryStore, WaIdentityMemoryStore, SenderKeyMemoryStore } from "zapo-js/store";
import * as root from "zapo-js";
import { run } from "./common.mjs";
if (process.env.STARTUP) { console.log(process.memoryUsage().rss, typeof root.WaClient); process.exit(0); }
const party = async () => {
  const reg = await generateRegistrationInfo(), signed = await generateSignedPreKey(1, reg.identityKeyPair.privKey), pre = await generatePreKeyPair(1);
  const s = { signal: new WaSignalMemoryStore(), preKey: new WaPreKeyMemoryStore(), session: new WaSessionMemoryStore(), identity: new WaIdentityMemoryStore() };
  await s.signal.setRegistrationInfo(reg); await s.signal.setSignedPreKey(signed); await s.preKey.putPreKey(pre);
  return { proto: new SignalProtocol(s), group: new SenderKeyManager(new SenderKeyMemoryStore()),
    bundle: { regId: reg.registrationId, identity: toSerializedPubKey(reg.identityKeyPair.pubKey), signedKey: { id: 1, publicKey: toSerializedPubKey(signed.keyPair.pubKey), signature: signed.signature }, oneTimeKey: { id: 1, publicKey: toSerializedPubKey(pre.keyPair.pubKey) } } };
};
const addr = (user, device = 0) => ({ user, server: "s.whatsapp.net", device });
const J = { A: addr("5215500000001"), B: addr("5215500000002") }, G = "120363041234567890@g.us";
run({
  encodeNode: (n) => encodeBinaryNodeStanza(n), decodeNode: (b) => decodeBinaryNodeStanza(b),
  encodeProto: (m) => proto.Message.encode(m).finish(), decodeProto: (b) => proto.Message.decode(b),
  keyPair: () => X25519.generateKeyPair().then((k) => ({ pub: k.pubKey, priv: k.privKey })),
  shared: (a, b) => X25519.scalarMult(a, b), sign: (k, m) => xeddsaSign(k, m), verify: (k, m, s) => xeddsaVerify(k, m, s),
  gcmEncrypt: (k, iv, p, aad) => aesGcmEncrypt(k, iv, p, aad), gcmDecrypt: (k, iv, c, aad) => aesGcmDecrypt(k, iv, c, aad),
  hkdf: (k, n, info) => hkdf(k, null, Buffer.from(info), n),
  async signal(devices) {
    const P = { A: await party(), B: await party() };
    await P.A.proto.establishOutgoingSession(J.B, P.B.bundle);
    const addrs = [];
    for (let i = 0; i < devices; i++) { const p = await party(), a = addr(`52156${10000000 + i}`, 1); addrs.push(a); await P.A.proto.establishOutgoingSession(a, p.bundle); }
    const first = await P.A.group.prepareGroupEncryption(G, J.A, new Uint8Array(16));
    await P.B.group.processSenderKeyDistributionPayload(G, J.A, first.distributionMessage.axolotlSenderKeyDistributionMessage);
    return {
      encrypt: (f, t, data) => P[f].proto.encryptMessage(J[t], data),
      decrypt: (me, f, m) => P[me].proto.decryptMessage(J[f], { type: m.type, ciphertext: m.ciphertext }),
      fanout: (plaintext) => P.A.proto.encryptMessagesBatch(addrs.map((address) => ({ address, plaintext }))),
      groupEncrypt: async (data) => (await P.A.group.prepareGroupEncryption(G, J.A, data)).ciphertext.ciphertext,
      groupDecrypt: (ciphertext) => P.B.group.decryptGroupMessage({ groupId: G, sender: J.A, ciphertext }),
    };
  },
}, { lib: "zapo", nativeEnv: process.env.ZAPO_NATIVE_BACKEND ?? "auto" });
```

</details>

<details><summary><code>pawsocket.mjs</code></summary>

```js
import { makeSocket, Curve, aesEncryptGCM, aesDecryptGCM, hkdf, generateSignalPubKey } from "@skidy89/pawsocket";
import { encodeBinaryNode, decodeBinaryNode } from "./node_modules/@skidy89/pawsocket/src/utils/WABinary/codec.ts";
import { Message } from "./node_modules/@skidy89/pawsocket/WAProto/index.ts";
import { run } from "./common.mjs";
if (process.env.STARTUP) { console.log(process.memoryUsage().rss, typeof makeSocket); process.exit(0); }
const party = (id) => { const sock = makeSocket({ authType: "memory" }); sock.auth.creds.me = { id }; return sock; };
const bundle = async (p) => {
  const pre = Curve.generateKeyPair(), c = p.auth.creds; await p.auth.keys.set({ "pre-key": { 1: pre } });
  p.prekeys.topUp = async () => {}; // would query the server; there is no server here
  return { registrationId: c.registrationId, identityKey: generateSignalPubKey(c.signedIdentityKey.pubKey), signedPreKeyId: c.signedPreKey.keyId,
    signedPreKey: generateSignalPubKey(c.signedPreKey.keyPair.pubKey), signedPreKeySignature: c.signedPreKey.signature, preKeyId: 1, preKey: generateSignalPubKey(pre.pubKey) };
};
const J = { A: "5215500000001@s.whatsapp.net", B: "5215500000002@s.whatsapp.net" }, G = "120363041234567890@g.us";
run({
  encodeNode: (n) => encodeBinaryNode(n), decodeNode: (b) => decodeBinaryNode(b),
  encodeProto: (m) => Message.encode(m).finish(), decodeProto: (b) => Message.decode(b),
  keyPair: () => { const k = Curve.generateKeyPair(); return { pub: k.pubKey, priv: k.privKey }; },
  shared: (a, b) => Curve.sharedKey(a, generateSignalPubKey(b)), sign: (k, m) => Curve.sign(k, m), verify: (k, m, s) => Curve.verify(k, m, s),
  gcmEncrypt: (k, iv, p, aad) => aesEncryptGCM(p, k, iv, aad), gcmDecrypt: (k, iv, c, aad) => aesDecryptGCM(c, k, iv, aad),
  hkdf: (k, n, info) => hkdf(k, n, { info }),
  async signal(devices) {
    const P = { A: party(J.A), B: party(J.B) };
    await P.A.sessions.renew(J.B, await bundle(P.B));
    const jids = [];
    for (let i = 0; i < devices; i++) { const jid = `52156${10000000 + i}:1@s.whatsapp.net`; jids.push(jid); await P.A.sessions.renew(jid, await bundle(party(jid))); }
    await P.B.senderKeys.store(G, J.A, (await P.A.senderKeys.encrypt(G, new Uint8Array(16))).distribution);
    return {
      encrypt: (f, t, data) => P[f].sessions.encrypt(J[t], data),
      decrypt: (me, f, m) => P[me].sessions.decrypt(J[f], m.type, m.ciphertext),
      fanout: (plaintext) => P.A.sessions.encryptMany(jids.map((jid) => ({ jid, plaintext }))),
      groupEncrypt: async (data) => (await P.A.senderKeys.encrypt(G, data)).ciphertext,
      groupDecrypt: (c) => P.B.senderKeys.decrypt(G, J.A, c),
    };
  },
}, { lib: "pawsocket" });
```

</details>

<details><summary><code>runner.mjs</code></summary>

```js
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { loadavg } from "node:os";
const BUN = process.env.BUN, REPS = +(process.env.REPS ?? 5), OUT = process.argv[2];
const libs = { baileys: ["baileys", {}], "zapo-js": ["zapo", { ZAPO_NATIVE_BACKEND: "js" }], "zapo-wasm": ["zapo", { ZAPO_NATIVE_BACKEND: "wasm" }], pawsocket: ["pawsocket", {}], empty: ["empty", {}] };
const rts = { node: (f) => ["node", [f + ".mjs"]], bun: (f) => [BUN, [f + ".mjs"]], jit: (f) => ["./out/" + f + "-jit", []], aot: (f) => ["./out/" + f + "-aot", []] };
let seed = 20261222; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const cells = Object.keys(libs).flatMap((l) => Object.keys(rts).map((r) => [l, r])).filter(([l, r]) => !(l === "pawsocket" && r === "node"));
const exec = (l, r, env) => { const [f, e] = libs[l], [c, a] = rts[r](f), t = performance.now();
  const p = spawnSync(c, a, { env: { ...process.env, ...e, ...env }, encoding: "utf8", maxBuffer: 1 << 26 }); return { ms: performance.now() - t, p }; };
for (let rep = 0; rep < 21; rep++) for (const [l, r] of shuffle([...cells])) { // startup; rep 0 warms the disk cache
  const { ms, p } = exec(l, r, { STARTUP: "1" });
  if (rep) appendFileSync(OUT, JSON.stringify({ kind: "startup", l, r, rep, ms, rss: parseInt(p.stdout), status: p.status, err: p.status ? p.stderr.slice(0, 300) : undefined }) + "\n"); }
console.log("startup done");
for (let rep = 0; rep < REPS; rep++) { for (const [l, r] of shuffle(cells.filter(([l]) => l !== "empty"))) {
  const load = loadavg()[0], { ms, p } = exec(l, r, {});
  let data; try { data = JSON.parse(p.stdout); } catch {}
  appendFileSync(OUT, JSON.stringify({ kind: "ops", l, r, rep, ms, load, status: p.status, err: data ? undefined : p.stderr.slice(0, 500), data }) + "\n"); }
  console.log("rep", rep, new Date().toISOString()); }
```

</details>

<details><summary><code>report.mjs</code></summary>

```js
import { readFileSync } from "node:fs";
const rows = readFileSync(process.argv[2], "utf8").trim().split("\n").map(JSON.parse);
const med = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const LIBS = ["baileys", "zapo-js", "zapo-wasm", "pawsocket"], RT = ["node", "bun", "jit", "aot"];
const f = (x) => x >= 1000 ? x.toFixed(0) : x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2);
const bad = rows.filter((r) => r.status !== 0 || (r.kind === "ops" && !r.data)); console.log("rows", rows.length, "failed", bad.length, bad.slice(0, 3));
const ops = rows.filter((r) => r.kind === "ops" && r.data);
const names = Object.keys(ops[0].data.results);
console.log("errors", ops.flatMap((r) => Object.entries(r.data.results).filter(([, v]) => v.error).map(([k, v]) => [r.l, r.r, k, v.error])));
console.log("distinct checks", [...new Set(ops.map((r) => JSON.stringify(r.data.checks)))]);
const cell = (l, r, n, key = "us") => { const v = ops.filter((x) => x.l === l && x.r === r).map((x) => med(x.data.results[n][key])); return v.length ? { m: med(v), lo: Math.min(...v), hi: Math.max(...v) } : null; };
const show = (c) => c ? `${f(c.m)} [${f(c.lo)}–${f(c.hi)}]` : "N/A";
const table = (key, list = names) => { for (const n of list) { console.log(`\n**\`${n}\`**\n\n| Librería | Node | Bun | Bun JIT | Bun AOT |\n|---|--:|--:|--:|--:|`); for (const l of LIBS) console.log(`| ${l} | ${RT.map((r) => show(cell(l, r, n, key))).join(" | ")} |`); } };
if (process.argv[3] === "cpu") table("cpuUs", names.filter((n) => /signal|group|curve/.test(n))); else table("us");
const st = (l, r, k) => { const v = rows.filter((x) => x.kind === "startup" && x.l === l && x.r === r && x.status === 0).map((x) => k === "ms" ? x.ms : x.rss / 2 ** 20); return v.length ? { m: med(v), lo: Math.min(...v), hi: Math.max(...v) } : null; };
for (const k of ["ms", "rss"]) { console.log(`\n**startup ${k}**\n\n| Librería | Node | Bun | Bun JIT | Bun AOT |\n|---|--:|--:|--:|--:|`); for (const l of ["empty", ...LIBS]) console.log(`| ${l} | ${RT.map((r) => show(st(l, r, k))).join(" | ")} |`); }
console.log("\npeak rss"); for (const l of LIBS) console.log(l, RT.map((r) => { const v = ops.filter((x) => x.l === l && x.r === r).map((x) => x.data.maxRssMB); return v.length ? show({ m: med(v), lo: Math.min(...v), hi: Math.max(...v) }) : "N/A"; }).join(" | "));
// ranking: a win only counts when the ranges do not overlap with the runner-up's
if (process.argv[3] !== "cpu") { console.log("\nwinners (clear = ranges do not overlap)"); for (const r of RT) for (const n of names) { const c = LIBS.map((l) => [l, cell(l, r, n)]).filter((x) => x[1]).sort((a, b) => a[1].m - b[1].m); console.log(r, n, c.map(([l, v]) => l + "=" + f(v.m)).join(" "), c[0][1].hi < c[1][1].lo ? "CLEAR " + c[0][0] : "TIE"); } }
console.log("max load", Math.max(...ops.map((r) => r.load)));
```

</details>

<details><summary>Mediana de cada proceso (µs)</summary>

```csv
operacion,libreria,entorno,p1,p2,p3,p4,p5
node.encode.small,baileys,node,12.6,8.99,10.6,10.5,8.31
node.encode.small,baileys,bun,13.0,13.0,13.3,22.7,13.2
node.encode.small,baileys,jit,13.3,22.1,12.7,23.3,18.3
node.encode.small,baileys,aot,5.84,10.4,13.7,6.91,6.40
node.encode.small,zapo-js,node,2.87,3.49,4.82,2.92,2.38
node.encode.small,zapo-js,bun,1.74,1.12,1.06,1.06,0.93
node.encode.small,zapo-js,jit,1.09,2.08,1.91,0.98,1.87
node.encode.small,zapo-js,aot,1.45,2.47,1.78,3.50,1.66
node.encode.small,zapo-wasm,node,2.19,2.13,2.13,2.78,2.81
node.encode.small,zapo-wasm,bun,1.91,1.01,2.36,1.08,1.05
node.encode.small,zapo-wasm,jit,1.17,1.53,1.17,0.92,1.70
node.encode.small,zapo-wasm,aot,1.68,2.76,2.60,1.42,1.52
node.encode.small,pawsocket,bun,1.34,2.29,2.21,1.36,2.43
node.encode.small,pawsocket,jit,1.39,1.48,3.01,1.31,1.34
node.encode.small,pawsocket,aot,2.46,2.33,1.42,1.39,1.30
node.decode.small,baileys,node,4.22,4.37,3.38,4.42,2.88
node.decode.small,baileys,bun,2.11,2.25,2.93,3.31,1.92
node.decode.small,baileys,jit,2.11,3.31,2.94,3.19,2.25
node.decode.small,baileys,aot,1.78,0.89,1.93,1.62,0.99
node.decode.small,zapo-js,node,1.43,1.21,2.33,2.04,1.37
node.decode.small,zapo-js,bun,1.29,2.20,1.64,1.35,2.10
node.decode.small,zapo-js,jit,1.38,1.99,1.17,1.40,2.60
node.decode.small,zapo-js,aot,1.83,1.54,1.48,1.41,1.49
node.decode.small,zapo-wasm,node,1.27,1.18,2.17,1.19,1.14
node.decode.small,zapo-wasm,bun,1.93,1.39,1.30,2.06,1.38
node.decode.small,zapo-wasm,jit,2.51,1.63,2.61,1.19,1.36
node.decode.small,zapo-wasm,aot,1.49,2.67,2.39,1.39,1.32
node.decode.small,pawsocket,bun,3.80,1.65,1.69,1.58,1.72
node.decode.small,pawsocket,jit,1.83,1.70,3.09,1.60,3.03
node.decode.small,pawsocket,aot,1.67,3.29,1.81,1.86,1.63
node.encode.large,baileys,node,3317,2681,3489,1950,2459
node.encode.large,baileys,bun,3994,3535,4407,3862,1931
node.encode.large,baileys,jit,5257,4084,3340,2290,2170
node.encode.large,baileys,aot,830,982,1998,1559,945
node.encode.large,zapo-js,node,201,199,273,238,248
node.encode.large,zapo-js,bun,219,149,215,291,142
node.encode.large,zapo-js,jit,131,145,151,201,204
node.encode.large,zapo-js,aot,275,198,336,198,225
node.encode.large,zapo-wasm,node,297,404,377,257,199
node.encode.large,zapo-wasm,bun,135,127,132,210,140
node.encode.large,zapo-wasm,jit,138,130,279,124,125
node.encode.large,zapo-wasm,aot,218,339,305,178,172
node.encode.large,pawsocket,bun,242,367,312,273,489
node.encode.large,pawsocket,jit,428,234,412,214,276
node.encode.large,pawsocket,aot,200,392,204,230,203
node.decode.large,baileys,node,676,606,500,491,499
node.decode.large,baileys,bun,564,579,413,364,354
node.decode.large,baileys,jit,541,419,506,315,375
node.decode.large,baileys,aot,112,133,261,220,125
node.decode.large,zapo-js,node,236,280,305,167,165
node.decode.large,zapo-js,bun,302,172,179,209,181
node.decode.large,zapo-js,jit,341,173,285,258,341
node.decode.large,zapo-js,aot,244,210,271,395,206
node.decode.large,zapo-wasm,node,214,270,159,247,179
node.decode.large,zapo-wasm,bun,162,157,237,193,160
node.decode.large,zapo-wasm,jit,293,278,337,151,206
node.decode.large,zapo-wasm,aot,369,394,351,228,188
node.decode.large,pawsocket,bun,282,424,392,251,423
node.decode.large,pawsocket,jit,430,301,376,257,265
node.decode.large,pawsocket,aot,259,236,218,411,216
proto.encode,baileys,node,2.18,4.33,2.61,1.92,3.02
proto.encode,baileys,bun,2.10,2.44,1.88,2.19,1.67
proto.encode,baileys,jit,1.77,2.70,2.76,2.42,1.38
proto.encode,baileys,aot,3.91,5.95,6.96,5.56,4.20
proto.encode,zapo-js,node,2.44,1.91,3.82,2.08,2.03
proto.encode,zapo-js,bun,2.48,1.69,1.74,2.13,1.64
proto.encode,zapo-js,jit,1.61,2.49,2.21,3.01,3.09
proto.encode,zapo-js,aot,3.92,3.58,4.74,5.37,3.13
proto.encode,zapo-wasm,node,3.18,3.56,2.00,3.58,2.10
proto.encode,zapo-wasm,bun,2.49,3.04,1.63,2.59,1.53
proto.encode,zapo-wasm,jit,1.98,1.58,2.44,1.76,1.61
proto.encode,zapo-wasm,aot,4.09,5.24,4.65,6.60,3.17
proto.encode,pawsocket,bun,2.44,2.24,2.58,2.77,2.48
proto.encode,pawsocket,jit,2.67,2.68,1.87,1.60,2.92
proto.encode,pawsocket,aot,5.57,4.85,5.71,7.53,4.93
proto.decode,baileys,node,1.08,2.20,1.09,1.00,0.97
proto.decode,baileys,bun,1.82,1.43,1.84,1.95,1.25
proto.decode,baileys,jit,1.97,1.80,1.74,1.53,1.23
proto.decode,baileys,aot,1.78,3.03,3.85,2.04,1.86
proto.decode,zapo-js,node,1.70,0.96,1.80,1.05,1.05
proto.decode,zapo-js,bun,1.96,1.30,1.25,1.30,1.21
proto.decode,zapo-js,jit,1.87,1.91,1.90,2.58,1.38
proto.decode,zapo-js,aot,3.23,3.38,2.90,3.35,3.36
proto.decode,zapo-wasm,node,1.34,1.70,1.36,1.05,1.05
proto.decode,zapo-wasm,bun,1.33,1.25,1.29,1.96,1.10
proto.decode,zapo-wasm,jit,1.98,1.18,2.00,1.18,1.20
proto.decode,zapo-wasm,aot,2.22,3.32,3.09,4.22,2.22
proto.decode,pawsocket,bun,2.88,1.72,2.80,1.86,3.16
proto.decode,pawsocket,jit,1.87,2.72,2.04,3.99,1.68
proto.decode,pawsocket,aot,5.06,1.89,5.05,2.26,1.86
curve.keygen,baileys,node,87.3,107,70.8,47.2,60.4
curve.keygen,baileys,bun,83.9,58.3,101,99.5,58.8
curve.keygen,baileys,jit,63.8,149,92.3,105,60.8
curve.keygen,baileys,aot,69.3,74.7,163,70.5,70.0
curve.keygen,zapo-js,node,191,183,162,199,123
curve.keygen,zapo-js,bun,91.3,93.1,93.7,113,93.8
curve.keygen,zapo-js,jit,88.8,92.2,95.9,90.0,71.9
curve.keygen,zapo-js,aot,90.4,96.6,87.5,106,97.8
curve.keygen,zapo-wasm,node,186,163,192,166,153
curve.keygen,zapo-wasm,bun,99.7,90.8,88.5,86.4,96.6
curve.keygen,zapo-wasm,jit,107,91.4,93.7,101,78.7
curve.keygen,zapo-wasm,aot,95.8,88.7,89.4,108,96.6
curve.keygen,pawsocket,bun,38.6,39.1,31.7,21.0,25.6
curve.keygen,pawsocket,jit,38.0,31.8,32.9,48.5,21.9
curve.keygen,pawsocket,aot,49.3,36.6,44.5,23.1,21.5
curve.ecdh,baileys,node,229,168,191,126,124
curve.ecdh,baileys,bun,283,161,260,188,163
curve.ecdh,baileys,jit,175,392,252,303,165
curve.ecdh,baileys,aot,366,294,375,166,172
curve.ecdh,zapo-js,node,45.0,37.5,76.4,61.1,38.8
curve.ecdh,zapo-js,bun,125,124,122,162,140
curve.ecdh,zapo-js,jit,118,121,135,124,102
curve.ecdh,zapo-js,aot,126,123,132,157,123
curve.ecdh,zapo-wasm,node,157,141,163,197,158
curve.ecdh,zapo-wasm,bun,215,355,238,271,452
curve.ecdh,zapo-wasm,jit,306,188,303,332,181
curve.ecdh,zapo-wasm,aot,221,187,320,345,173
curve.ecdh,pawsocket,bun,112,76.7,97.4,62.3,65.1
curve.ecdh,pawsocket,jit,111,112,87.2,139,52.3
curve.ecdh,pawsocket,aot,125,98.8,117,57.8,96.7
curve.sign,baileys,node,176,95.0,145,99.1,95.0
curve.sign,baileys,bun,208,128,157,205,120
curve.sign,baileys,jit,138,304,186,290,138
curve.sign,baileys,aot,354,235,327,282,144
curve.sign,zapo-js,node,906,949,1059,773,739
curve.sign,zapo-js,bun,1984,1954,1720,1617,1939
curve.sign,zapo-js,jit,1931,1803,1807,1699,1570
curve.sign,zapo-js,aot,1134,1048,1051,1095,1078
curve.sign,zapo-wasm,node,170,110,172,129,123
curve.sign,zapo-wasm,bun,220,125,226,290,223
curve.sign,zapo-wasm,jit,194,119,207,230,136
curve.sign,zapo-wasm,aot,139,278,224,227,120
curve.sign,pawsocket,bun,79.1,48.6,39.0,67.2,48.3
curve.sign,pawsocket,jit,77.9,78.4,48.4,98.8,40.1
curve.sign,pawsocket,aot,93.0,68.7,89.4,67.7,67.8
curve.verify,baileys,node,150,146,221,151,149
curve.verify,baileys,bun,325,186,226,193,187
curve.verify,baileys,jit,292,429,230,443,190
curve.verify,baileys,aot,455,239,220,325,193
curve.verify,zapo-js,node,475,392,344,360,440
curve.verify,zapo-js,bun,398,377,346,301,341
curve.verify,zapo-js,jit,323,311,389,318,309
curve.verify,zapo-js,aot,334,295,259,316,313
curve.verify,zapo-wasm,node,244,477,392,221,212
curve.verify,zapo-wasm,bun,460,304,406,591,253
curve.verify,zapo-wasm,jit,407,257,310,480,257
curve.verify,zapo-wasm,aot,465,534,402,469,246
curve.verify,pawsocket,bun,69.5,63.4,93.1,85.2,71.6
curve.verify,pawsocket,jit,89.3,98.5,85.4,72.0,60.8
curve.verify,pawsocket,aot,136,97.3,113,85.6,97.8
sym.gcm.encrypt1k,baileys,node,7.23,12.3,6.52,4.90,5.85
sym.gcm.encrypt1k,baileys,bun,2.91,2.00,2.17,2.15,1.86
sym.gcm.encrypt1k,baileys,jit,2.07,2.14,2.74,3.94,1.85
sym.gcm.encrypt1k,baileys,aot,4.10,2.08,2.17,2.91,1.80
sym.gcm.encrypt1k,zapo-js,node,6.68,4.53,14.5,12.3,14.3
sym.gcm.encrypt1k,zapo-js,bun,3.92,2.26,2.95,2.06,3.00
sym.gcm.encrypt1k,zapo-js,jit,2.11,2.12,3.74,1.95,2.92
sym.gcm.encrypt1k,zapo-js,aot,3.49,3.36,3.40,2.78,2.38
sym.gcm.encrypt1k,zapo-wasm,node,5.05,9.07,8.68,14.0,12.9
sym.gcm.encrypt1k,zapo-wasm,bun,3.09,2.90,2.23,2.18,1.92
sym.gcm.encrypt1k,zapo-wasm,jit,2.33,3.78,2.19,3.07,3.16
sym.gcm.encrypt1k,zapo-wasm,aot,1.98,4.24,3.21,3.50,2.19
sym.gcm.encrypt1k,pawsocket,bun,3.26,2.41,2.96,2.20,2.72
sym.gcm.encrypt1k,pawsocket,jit,2.21,3.23,3.06,2.90,2.74
sym.gcm.encrypt1k,pawsocket,aot,4.35,3.36,4.50,2.86,3.07
sym.gcm.decrypt1k,baileys,node,6.50,10.1,6.36,4.47,6.32
sym.gcm.decrypt1k,baileys,bun,4.24,4.36,2.32,2.67,2.12
sym.gcm.decrypt1k,baileys,jit,2.41,2.58,3.25,4.43,2.01
sym.gcm.decrypt1k,baileys,aot,4.60,2.14,2.95,3.60,1.96
sym.gcm.decrypt1k,zapo-js,node,7.36,5.17,3.74,3.70,3.33
sym.gcm.decrypt1k,zapo-js,bun,3.80,2.29,1.89,3.01,2.02
sym.gcm.decrypt1k,zapo-js,jit,1.79,1.79,2.86,3.91,2.81
sym.gcm.decrypt1k,zapo-js,aot,2.59,2.15,3.39,3.64,3.36
sym.gcm.decrypt1k,zapo-wasm,node,5.48,7.21,6.38,3.50,5.22
sym.gcm.decrypt1k,zapo-wasm,bun,2.98,2.05,2.95,3.96,2.18
sym.gcm.decrypt1k,zapo-wasm,jit,2.78,3.12,4.55,4.10,3.23
sym.gcm.decrypt1k,zapo-wasm,aot,1.96,4.09,3.01,1.85,1.82
sym.gcm.decrypt1k,pawsocket,bun,2.83,2.89,2.90,1.69,2.50
sym.gcm.decrypt1k,pawsocket,jit,1.74,2.81,2.87,1.99,3.04
sym.gcm.decrypt1k,pawsocket,aot,4.07,3.10,4.12,2.04,2.89
sym.hkdf112,baileys,node,4.96,10.5,8.38,5.92,5.45
sym.hkdf112,baileys,bun,5.85,12.6,5.24,8.08,5.13
sym.hkdf112,baileys,jit,8.24,10.2,9.43,13.1,5.73
sym.hkdf112,baileys,aot,19.8,7.37,15.2,8.58,7.48
sym.hkdf112,zapo-js,node,16.1,9.78,21.7,9.76,9.83
sym.hkdf112,zapo-js,bun,8.17,4.22,5.42,6.50,3.97
sym.hkdf112,zapo-js,jit,8.30,6.47,5.86,8.56,6.30
sym.hkdf112,zapo-js,aot,3.89,5.19,5.86,8.44,4.08
sym.hkdf112,zapo-wasm,node,16.0,15.0,11.9,9.59,9.94
sym.hkdf112,zapo-wasm,bun,5.24,6.08,6.45,8.23,4.62
sym.hkdf112,zapo-wasm,jit,6.24,6.43,8.48,3.86,7.62
sym.hkdf112,zapo-wasm,aot,3.81,7.86,5.51,3.67,3.92
sym.hkdf112,pawsocket,bun,3.93,6.96,4.12,4.21,5.35
sym.hkdf112,pawsocket,jit,8.48,4.87,6.53,4.67,6.87
sym.hkdf112,pawsocket,aot,9.07,6.87,8.07,7.35,6.87
signal.pingpong,baileys,node,2304,1732,2179,1450,1438
signal.pingpong,baileys,bun,1784,2442,2354,2170,1379
signal.pingpong,baileys,jit,1809,1755,2403,3465,1509
signal.pingpong,baileys,aot,2520,1472,2667,3030,2642
signal.pingpong,zapo-js,node,1260,1065,1961,951,1045
signal.pingpong,zapo-js,bun,951,1014,1047,1032,1123
signal.pingpong,zapo-js,jit,952,922,1101,1126,680
signal.pingpong,zapo-js,aot,925,1080,1319,890,1015
signal.pingpong,zapo-wasm,node,2014,1637,1773,1245,1142
signal.pingpong,zapo-wasm,bun,1611,1592,1863,1238,1790
signal.pingpong,zapo-wasm,jit,1573,1748,1931,1333,2073
signal.pingpong,zapo-wasm,aot,1446,1893,1792,1124,1170
signal.pingpong,pawsocket,bun,1633,1466,1585,1175,1316
signal.pingpong,pawsocket,jit,1221,1530,1365,1499,1269
signal.pingpong,pawsocket,aot,1371,1142,1302,1087,985
signal.fanout50,baileys,node,11021,12020,14546,7972,12331
signal.fanout50,baileys,bun,6845,5870,8315,9110,6353
signal.fanout50,baileys,jit,6265,9209,8120,13138,5173
signal.fanout50,baileys,aot,7108,7305,10958,13219,10660
signal.fanout50,zapo-js,node,2626,1478,1718,1994,1815
signal.fanout50,zapo-js,bun,1304,1452,1624,1057,1662
signal.fanout50,zapo-js,jit,917,946,1433,1098,978
signal.fanout50,zapo-js,aot,873,1768,1382,953,1415
signal.fanout50,zapo-wasm,node,2821,2852,2845,1544,1614
signal.fanout50,zapo-wasm,bun,1194,865,1421,1810,1259
signal.fanout50,zapo-wasm,jit,1063,1092,1599,1006,1569
signal.fanout50,zapo-wasm,aot,1449,1166,1032,926,898
signal.fanout50,pawsocket,bun,1417,1315,1278,1225,1204
signal.fanout50,pawsocket,jit,1392,1228,1579,1264,1078
signal.fanout50,pawsocket,aot,1361,1312,1283,1176,1178
group.encrypt,baileys,node,314,357,543,224,360
group.encrypt,baileys,bun,248,204,401,438,199
group.encrypt,baileys,jit,510,305,362,488,227
group.encrypt,baileys,aot,337,464,459,515,322
group.encrypt,zapo-js,node,1159,815,933,1215,1025
group.encrypt,zapo-js,bun,1979,2049,2110,1569,2482
group.encrypt,zapo-js,jit,1654,1662,2002,1751,1642
group.encrypt,zapo-js,aot,1079,1013,1281,965,957
group.encrypt,zapo-wasm,node,206,173,292,143,145
group.encrypt,zapo-wasm,bun,231,156,188,328,249
group.encrypt,zapo-wasm,jit,196,146,244,143,255
group.encrypt,zapo-wasm,aot,179,151,247,180,244
group.encrypt,pawsocket,bun,73.0,63.9,85.9,60.8,99.0
group.encrypt,pawsocket,jit,61.1,58.2,106,59.7,57.3
group.encrypt,pawsocket,aot,85.7,87.8,64.8,98.3,60.5
group.decrypt,baileys,node,368,371,530,229,320
group.decrypt,baileys,bun,586,254,545,575,261
group.decrypt,baileys,jit,272,240,263,252,287
group.decrypt,baileys,aot,571,328,514,658,354
group.decrypt,zapo-js,node,649,518,521,533,538
group.decrypt,zapo-js,bun,460,410,416,441,356
group.decrypt,zapo-js,jit,428,389,447,392,356
group.decrypt,zapo-js,aot,412,424,340,301,246
group.decrypt,zapo-wasm,node,452,401,614,260,256
group.decrypt,zapo-wasm,bun,500,306,387,654,295
group.decrypt,zapo-wasm,jit,681,270,472,286,615
group.decrypt,zapo-wasm,aot,504,268,504,307,275
group.decrypt,pawsocket,bun,272,375,277,197,231
group.decrypt,pawsocket,jit,203,269,315,192,227
group.decrypt,pawsocket,aot,224,357,312,229,255
```

</details>
