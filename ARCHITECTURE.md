# ARCHITECTURE — MIDOO BOOKS

> Documento vivo. Última actualización: 2026-05-30.

---

## 1. Visión del producto

**MIDOO BOOKS** es una herramienta de maquetación editorial de escritorio que permite a autores independientes, diseñadores y pequeñas editoriales crear libros de calidad profesional sin depender de Canva, InDesign ni herramientas de suscripción.

### Para quién

| Perfil | Necesidad |
|---|---|
| Autor independiente | Escribir y exportar a PDF/EPUB listo para imprimir sin curva técnica |
| Diseñador editorial | Personalizar tipografía, estilos y layout por sección |
| Pequeña editorial | Gestionar catálogo de títulos con persistencia local y exportación multiformato |

### Principio rector

> El autor escribe. MIDOO maqueta. El lector lee.

La separación contenido/presentación es absoluta: el texto vive en bloques estructurados, el diseño vive en estilos de libro configurables. El usuario nunca toca CSS ni puntos tipográficos directamente.

---

## 2. Stack tecnológico actual

| Tecnología | Versión | Rol |
|---|---|---|
| **SvelteKit** | ^2.16 | Framework web / App Shell |
| **Svelte 5** | ^5.25 | UI con runes (`$state`, `$derived`, `$props`, `$effect`) |
| **TypeScript** | ^5.8 | Tipado estricto en todo el proyecto |
| **Vite** | ^6.2 | Bundler de desarrollo y build web |
| **Electron** | ^45.4 | Shell nativo Windows/Mac/Linux |
| **electron-builder** | ^25.1 | Empaquetado e instaladores (.exe, .dmg, .AppImage) |
| **sql.js** | ^1.12 | SQLite en WASM puro (sin compilación nativa) |
| **esbuild** | ^0.21 | Compilación de TypeScript de Electron → CJS |
| **docx** | ^9.6 | Exportación a Microsoft Word (.docx) |
| **jszip** | ^3.10 | Construcción de archivos EPUB |
| **gray-matter** | ^4.0 | Parsing de YAML frontmatter en importación Markdown |
| **marked** | ^13.0 | Conversión Markdown → bloques estructurados |

### Por qué estas elecciones

- **Svelte 5 Runes**: reactividad granular sin overhead, ideal para editor con estado complejo (inspector, paginación, zoom).
- **sql.js sobre better-sqlite3**: WASM puro, sin compilación nativa — funciona con cualquier versión de Node.js/Electron sin recompilar.
- **Motor de paginación propio**: en lugar de Paged.js, se construyó un motor TypeScript puro (`page-layout-engine.ts`) con medición de texto DOM en tiempo real. Permite control total de saltos de página, flujo de bloques y métricas físicas.
- **printToPDF + CSS `@page`**: la exportación PDF usa `webContents.printToPDF()` de Electron sobre una ruta de render dedicada. El tamaño de página lo controla CSS `@page { size: Xmm Ymm }` para generar MediaBox estándar.
- **Electron sobre Tauri**: el renderer SvelteKit se puede reutilizar como app web sin cambios. Tauri requeriría adaptar la capa de archivos a Rust.

---

## 3. Arquitectura de 3 capas

```
┌──────────────────────────────────────────────────────────────────┐
│  CAPA 1 — Core Editorial                                         │
│  src/lib/core/                                                   │
│                                                                  │
│  TypeScript puro. CERO dependencias de plataforma.              │
│  ✓ Dominio: Book, Section, Block, Asset, Layout, Export         │
│  ✓ Motor de paginación: page-layout-engine.ts                   │
│  ✓ Estilos editoriales: book-styles.ts                          │
│  ✓ Geometría de página: document-page-geometry.ts               │
│  ✓ Catálogos: section-type-catalog, block-type-catalog          │
│  ✗ NO: fs, electron, svelte, sql.js, window*, document*         │
│  (* excepto BrowserPreviewTextMeasurer que necesita DOM)         │
└──────────────────────────┬───────────────────────────────────────┘
                           │  importa tipos + funciones puras
┌──────────────────────────▼───────────────────────────────────────┐
│  CAPA 2 — App Shell                                              │
│  src/  (SvelteKit)  +  electron/ (proceso principal)            │
│                                                                  │
│  ✓ Componentes Svelte, routing, editor de contenido             │
│  ✓ Motor de preview paginado con zoom físico                    │
│  ✓ Módulos: Library, Content, Assets, Layout, Styles,          │
│             Preview, Export                                      │
│  ✓ Comunica con Capa 3 exclusivamente vía IPlatformAdapter      │
│  ✗ NO importa sql.js directamente                               │
│  ✗ NO accede a fs directamente (usa adapter)                    │
└──────────────────────────┬───────────────────────────────────────┘
                           │  IPC Electron / contextBridge
┌──────────────────────────▼───────────────────────────────────────┐
│  CAPA 3 — Persistencia                                           │
│  electron/database/ + src/lib/persistence/                      │
│                                                                  │
│  ✓ sql.js SQLite: BookRepo, SectionRepo, BlockRepo,             │
│              AssetRepo, LayoutRepo, ExportRepo                  │
│  ✓ Migraciones versionadas (v1–v11+)                            │
│  ✓ ElectronAdapter (contextBridge → IPC → main process)        │
│  ✓ WebAdapter (stub para modo web sin Electron)                 │
│  ✗ NO importa módulos de SvelteKit ($app/...)                   │
│  ✗ NO importa componentes Svelte                                │
└──────────────────────────────────────────────────────────────────┘
```

---

## 4. Estructura de carpetas actual

```
midoo-books/
│
├── ARCHITECTURE.md              ← este archivo
├── DEVELOPMENT.md               ← guía de setup y scripts
├── Instrucciones.md             ← manual del módulo Maqueta
├── package.json
├── vite.config.js               ← puerto 5178, strictPort: true
├── svelte.config.js
│
├── electron/                    ← Proceso principal Electron
│   ├── main/
│   │   ├── index.ts             BrowserWindow, ciclo de vida
│   │   ├── app-protocol.ts     protocolo app://midoo/ (UI en producción)
│   │   └── register-media-protocol.ts  protocolo midoo-media://
│   ├── preload/
│   │   └── index.ts             contextBridge → window.electronAPI
│   ├── ipc/
│   │   ├── index.ts             Registro central de handlers
│   │   └── handlers/
│   │       ├── app.handlers.ts
│   │       ├── db.handlers.ts
│   │       ├── fs.handlers.ts
│   │       ├── books.handlers.ts
│   │       ├── sections.handlers.ts
│   │       ├── blocks.handlers.ts
│   │       ├── assets.handlers.ts
│   │       ├── layout.handlers.ts
│   │       └── exports.handlers.ts
│   ├── database/
│   │   ├── connection.ts        Apertura segura, persist()/flush, copias y restauración
│   │   ├── db-files.ts          Escritura atómica, copias rotativas, inspección
│   │   ├── migrations.ts        Esquema versionado (v1–v11+)
│   │   ├── repositories/        BookRepo, SectionRepo, BlockRepo,
│   │   │                        AssetRepo, LayoutRepo, ExportRepo
│   │   └── mappers/             row → dominio (book, section, block, ...)
│   ├── lib/
│   │   ├── image-dimensions.ts
│   │   └── book-media-paths.ts
│   └── services/
│       └── asset-import.ts
│
├── src/                         ← App Shell (SvelteKit)
│   ├── app.html
│   ├── app.css
│   ├── lib/
│   │   ├── core/
│   │   │   ├── domain/          Tipos: block, section, book, layout,
│   │   │   │                    asset, export (branded IDs, interfaces)
│   │   │   └── editorial/       Motor editorial puro:
│   │   │       ├── page-layout-engine.ts      Paginación con flujo de bloques
│   │   │       ├── page-layout-model.ts       Tipos del motor
│   │   │       ├── browser-preview-text-measurer.ts  Medición DOM
│   │   │       ├── document-layout-metrics.ts
│   │   │       ├── document-page-geometry.ts
│   │   │       ├── book-styles.ts             Roles tipográficos + CSS
│   │   │       ├── preview-page-style.ts
│   │   │       ├── block-type-catalog.ts
│   │   │       ├── section-type-catalog.ts
│   │   │       ├── block-layout.ts
│   │   │       ├── blocks-to-markdown.ts
│   │   │       ├── image-block-content.ts
│   │   │       ├── chapter-opening-content.ts
│   │   │       └── title-page-content.ts
│   │   ├── persistence/
│   │   │   ├── index.ts         getPlatformAdapter() factory
│   │   │   └── adapters/
│   │   │       ├── IPlatformAdapter.ts   Contrato completo
│   │   │       ├── ElectronAdapter.ts    Implementación Electron
│   │   │       ├── WebAdapter.ts         Stub web (sin IPC)
│   │   │       └── electron.d.ts         Tipos de window.electronAPI
│   │   ├── services/            Capa de servicio (thin wrappers + lógica)
│   │   │   ├── books.service.ts
│   │   │   ├── content.service.ts
│   │   │   ├── assets.service.ts
│   │   │   ├── layout.service.ts
│   │   │   ├── styles.service.ts
│   │   │   ├── preview-layout.service.ts
│   │   │   └── export.service.ts        Markdown, EPUB, DOCX, PDF
│   │   └── components/
│   │       ├── preview/
│   │       │   └── BookPagedPreview.svelte
│   │       ├── SectionTypeSelect.svelte
│   │       └── MarkdownImportUnifiedModal.svelte
│   └── routes/
│       ├── +layout.svelte       Root layout (app.css)
│       ├── library/             Lista de libros
│       ├── books/new/           Crear libro
│       ├── books/[bookId]/
│       │   ├── +layout.svelte   Sidebar de navegación del libro
│       │   ├── overview/        Descripción y metadatos
│       │   ├── content/         Editor de secciones y bloques
│       │   ├── assets/          Gestión de imágenes
│       │   ├── styles/          Estilos editoriales por rol
│       │   ├── layout/          Formato físico, márgenes, numeración
│       │   ├── preview/         Vista previa paginada con zoom
│       │   └── export/          Exportación multiformato
│       └── export-render/[bookId]/  Ruta headless para printToPDF
│
├── dist-electron/               ← Compilados Electron (no commitear)
│   ├── main.cjs
│   └── preload.cjs
├── build/                       ← Build estático SvelteKit (no commitear)
└── scripts/
    ├── build-electron.mjs       Compilación con esbuild
    └── verify-db.mjs            Diagnóstico de base de datos
```

---

## 5. Modelo de dominio

### Entidades principales

```
BookProject
  │
  ├── LayoutSettings          (1:1) — Formato, tipografía, estilos, TOC, header/footer
  │
  ├── DocumentSection[]       (1:N) — Capítulos, prólogos, portadas, etc.
  │   └── DocumentBlock[]     (1:N) — Unidades de contenido dentro de cada sección
  │
  ├── Asset[]                 (1:N) — Imágenes importadas
  │
  └── ExportJob[]             (1:N) — Historial de exportaciones
```

### Tipos de sección (`SectionType`)
`COVER`, `BACK_COVER`, `BLANK`, `TITLE_PAGE`, `CREDITS`, `RIGHTS`, `DEDICATION`,
`TOC`, `PREFACE`, `PROLOGUE`, `PART`, `CHAPTER`, `EPILOGUE`, `APPENDIX`, `AUTHOR_NOTE`,
`BIBLIOGRAPHY`, `INDEX_ANALYTICAL`, `COLOPHON`, `SPECIAL`

`PART` es una página separadora a sangre (etiqueta, título, subtítulo y lista de los capítulos que agrupa hasta la siguiente Parte); sus bloques no se componen. Colores en `components_config_json.parts`.

### Tipos de bloque (`BlockType`)
| Tipo | Descripción | Superficie de edición |
|---|---|---|
| `HEADING_1`–`4` | Títulos jerárquicos | Campo corto |
| `PARAGRAPH` | Texto corrido (admite formato en línea) | Textarea grande |
| `CODE` | Código con resaltado; variantes código / sintaxis / error / salida (`contentJson`: `language`, `variant`) | Textarea monoespaciada (Enter conserva la sangría, Tab = 4 espacios, Ctrl/⌘+Enter = párrafo debajo) + selectores de lenguaje y tipo |
| `CALLOUT` | Caja (nota, cuidado, regla…): cuerpo Markdown con párrafos, listas y código; `contentJson` = `kind`, `label` | Textarea (Enter = salto, Ctrl/⌘+Enter = salir) + selector de tipo |
| `TABLE` | Tabla en Markdown (`| a | b |`); `contentJson` = `caption`, `compact` | Textarea monoespaciada + pie + «Ordenar» |
| `LIST` | Lista con viñetas, numerada o de casillas, anidada; el texto es Markdown (`- `, `1. `, `- [ ] `, 2 espacios por nivel) | Textarea grande (Enter continúa la marca, Tab/Mayús+Tab cambian de nivel) |
| `QUOTE` | Cita o bloque destacado | Textarea grande |
| `CENTERED_PHRASE` | Dedicatoria, epígrafe | Textarea mediana |
| `IMAGE` | Imagen con caption y alt | Inspector visual |
| `SEPARATOR` | Línea divisoria | Sin texto |
| `PAGE_BREAK` | Salto de página explícito | Sin texto |
| `CHAPTER_OPENING` | Hero de apertura de capítulo (imagen + texto posicionado) | Inspector estructurado |
| `TITLE_PAGE` | Portadilla con slots fijos (serie, título, autor, editorial) | Inspector estructurado |

### Formato en línea (`inline-markdown.ts`)
El texto de los bloques de texto y de los elementos de lista es Markdown en línea: `**negrita**`, `*cursiva*`/`_cursiva_`, `` `código` ``, `[texto](https://…)` y escapes con `\`. Un único análisis (segmentos con marcas, en caché) sirve para:
- `renderInlineHtml()` — HTML que pintan `BookPage` y el medidor (mismo HTML → misma altura). El EPUB usa la variante sin estilos en línea; el DOCX convierte los segmentos en *runs*.
- `inlinePlainText()` — texto visible (cortes de página, vista de lista del editor, títulos de sección importados).
- `sliceInline()` — un trozo del texto visible otra vez en Markdown equilibrado: un párrafo partido entre páginas no deja `**` abiertos.
- `mapInlineText()` — la guionización solo toca el texto normal, nunca el código ni los enlaces.
Las reglas de énfasis son las de CommonMark simplificadas (`_` no actúa entre letras: `p_orden_id` sin comillas no se vuelve cursiva). Probado contra `marked` en los 2.000+ párrafos del libro técnico: mismo resultado.

### Bloque Código (`code-content.ts`, `code-html.ts`)
- Resaltado con **highlight.js** (núcleo + 18 lenguajes registrados a mano; `sql` usa la gramática `pgsql`). El HTML resaltado se parte en renglones del código fuente (`splitHighlightedLines` cierra y reabre los `<span>`), cada uno en un `<div class="cl">` con sangría francesa. Colores en línea según el tema.
- Configuración del libro en `layout_settings.code_config_json` (migración v16; Maqueta → Código): tema oscuro/claro, color del filete, **columnas que deben caber** (el cuerpo baja en formatos estrechos sin pasar del rol «Código» ni del mínimo), renglones que no se parten, resaltado sí/no.
- Variantes: `code`, `norun` (filete discontinuo), `error` (filete rojo), `output` (fondo claro, sin colores, un poco más pequeña).
- Rol de estilo `CODE` (familia monoespaciada, cuerpo máximo, interlineado, márgenes).
- EPUB: `<pre class="code code-dark|light|output">` con los mismos colores; DOCX: un párrafo sombreado por renglón en Consolas; Markdown: ``` con la info de pandoc (`{.sql .norun}`).

### Cajas, tablas y figuras (`components-config.ts`, `callout-html.ts`, `table-html.ts`, `figure-numbering.ts`)
- Configuración del libro en `layout_settings.components_config_json` (migración v17; Maqueta → Cajas, tablas y figuras): etiqueta, fondo, filete, color de etiqueta y forma (filete, recuadro, filete arriba, fondo oscuro) de cada tipo de caja — por defecto los 9 del libro técnico; cabecera y bandas de las tablas; numeración y estilo de los pies de figura.
- Caja: etiqueta en la familia de títulos (`headingFontFamily`) y cuerpo con el rol `CALLOUT`. Un tipo desconocido usa el aspecto de «nota» con su nombre.
- Tabla: columnas de ancho fijo calculado con el contenido de toda la tabla (`table-layout: fixed`), así cada trozo partido mide lo mismo; cabecera repetida; compacta (letra al 92 %) con 4 columnas o más; rol `TABLE`.
- Figuras: «Figura 9.1 — pie» (o «Figura 1») numerado en orden de lectura sobre una copia de los bloques, como «Día {n}»; también en EPUB y DOCX. El número de capítulo sale del título («Capítulo 9 — …», «Anexo B — …»).

### Estructura de sección (`section-structure.ts`, `part-html.ts`)
- `DocumentSection.settingsJson` guarda, junto a los ajustes de `page-decoration.ts`: `label` («Capítulo 9», «Anexo C»; vacío = se deduce de «Capítulo 9 — Nombre» con `splitLabeledTitle`), `subtitle` (Partes), `h2StartsPage` (cada Título 2 en página nueva: solucionarios) y `tocHeadings` (false = sus Títulos 2 no van al índice). Inspector de sección en Contenido.
- Título de capítulo partido (`components_config_json.headings.chapterStyle = 'split'`): «CAPÍTULO 9» pequeño en color de acento, nombre debajo y filete. `splitChapterTitleHtml` lo pinta y el motor lo mide con el mismo HTML.

### Importación de Markdown (`markdown-to-blocks.ts`, `markdown-book-import.ts`)
- Lexer de `marked`. `#`–`####` → Título 1–4 (sin atributos de pandoc `{…}`); párrafos con su formato en línea; listas → `LIST`; `>` → Cita; `---` → Separador (filete) y `* * *` → Separador con asterismo «⁂» (cambio de escena); `[[PAGE_BREAK]]` y `<!-- pagebreak -->` → Salto; `<center>` → Línea centrada.
- Cajas de pandoc `::: tipo … :::` → bloque Caja de ese tipo (el cuerpo se guarda en Markdown); `::: nivel` → Etiqueta en píldora.
- Código → bloque Código: ```sql, ```{.sql .norun}, ```{.sql .error}; ```text / ```console → salida. Tablas → bloque Tabla.
- Libro completo: cada `#` abre sección (un `#` dentro de un bloque de código no cuenta); el título de la sección se guarda como texto plano. «Parte I — …» crea una sección `PART` (su primer párrafo pasa a subtítulo); «Anexo» → `APPENDIX`. Opción «Añadir el título como Título 1» (por defecto sí): cada sección de texto empieza con su título como bloque.

### Importar proyecto (`libro.yaml`) — `project-manifest.ts`, `project-reader.ts`, `project-import.ts`
Biblioteca → «Importar proyecto…» (solo escritorio). Un proyecto es una carpeta con los Markdown del libro y un `libro.yaml` que dice el orden (lo que en una herramienta de autor suele estar fijo en un script):

```yaml
titulo: PostgreSQL Functions
subtitulo: Guía Profesional de Diseño y Performance
lema: Cómo escribir funciones que escalan…   # descripción del libro
autor: Junior C. Rodríguez V.
idioma: es
plantilla: tecnico          # tecnico | ninguna
formato: 7x10               # 7x10 | 6x9 | a5 (se puede cambiar al importar)
fuentes: tools/fonts        # opcional; no duplica las que trae la plantilla
diagramas: diagrams/diagramas.json   # [{ match, svg, caption }] para <!-- DIAGRAMA: … -->
portada: { imagen: tools/portada.svg, antetitulo: …, edicion: … }
contenido:
  - portada
  - legal: extras/legal.md                   # letra pequeña anclada al pie
  - indice
  - archivo: front/01-como-leer.md
    tipo: prefacio                           # capitulo, anexo, prologo, prefacio, autor…
  - parte: I                                 # → «Parte I»; o un texto («Material de apoyo»)
    titulo: Criterio y diseño
    subtitulo: Antes de escribir funciones…
  - archivo: capitulos/01-*.md               # * y ? en el nombre del archivo
  - titulo: Anexo A — Solucionario de retos  # varios archivos en una sección
    intro: Aquí están mis soluciones…
    archivos: anexos/A-solucionario/reto-*.md
    cadaH2EnPagina: true
  - archivo: anexos/E-glosario.md
    h2EnIndice: false
```

- **Main** (`electron/lib/project-reader.ts`, IPC `projects:pick` / `projects:reload`): diálogo de carpeta, YAML con `js-yaml`, patrones en orden natural, solo dentro de la carpeta (`..` y rutas absolutas se rechazan). Devuelve un `ProjectBundle` con los textos, diagramas, fuentes (`latin` antes que `latin-ext`), portada, errores y avisos.
- **Renderer**: `buildProjectSections()` convierte el bundle en secciones y bloques (pura, con pruebas); `project-import.service.ts` crea el libro, aplica la plantilla y su formato, importa fuentes (sin duplicar familia/peso/estilo: `importFontIfNew`), diagramas y portada (también `book.coverAssetId`) y guarda todo. Las secciones no fuerzan página derecha (como el libro de referencia).
- `<!-- DIAGRAMA: … -->` → bloque Imagen cuyo pie sale de `diagramas.json`; con la plantilla técnica se quita «Figura 9.1 — » del pie porque la numeración es automática. Sin mapa → aviso.
- El diálogo (`ProjectImportDialog.svelte`) muestra secciones, recursos y avisos (tipos de caja sin estilo, renglones de código de más de 90 caracteres, archivos que faltan) antes de importar; «Volver a leer» relee la carpeta tras corregir el YAML.
- PostgreSQL Functions (42 archivos, 4.093 bloques) se importa en ~2 s.

### Esquema SQLite (tablas activas)

| Tabla | Descripción |
|---|---|
| `app_settings` | Preferencias clave/valor de la aplicación |
| `book_projects` | Metadatos del libro (título, autor, idioma) y `publication_json` (v18: ISBN, editorial, fecha, serie, palabras clave, resumen de accesibilidad — `publication-metadata.ts`) |
| `document_sections` | Secciones del libro con tipo, orden, opciones TOC |
| `document_blocks` | Bloques de contenido con tipo, texto, contentJson, layout |
| `assets` | Imágenes importadas con ruta de almacenamiento |
| `layout_settings` | Geometría, tipografía, estilos JSON, configuración editorial; `typography_config_json` (v18: sangrar el primer párrafo, versalitas al empezar capítulo) |
| `export_jobs` | Historial de exportaciones con estado y ruta de salida |

### Sangría y versalitas (`paragraph-typography.ts`, `typography-config.ts`)
- `LayoutSettings.firstLineIndent` (mm) se aplica desde la v18 (antes existía sin efecto; la migración la pone a 0 en los libros existentes para que no cambien). Maqueta → Tipografía.
- `paragraphTreatments()` decide por sección qué párrafos llevan sangría y cuál abre con versalitas: solo párrafos normales alineados a la izquierda o justificados y no anclados; sin sangría tras título, separador, imagen, cita o lista (salvo «Sangrar también el primer párrafo»); nunca en portada, créditos, dedicatoria, índice ni Partes. Con versalitas, el primer párrafo de capítulo, prólogo, epílogo o prefacio lleva sus primeras N palabras en versalitas y va sin sangría.
- La misma decisión la usan el motor, el EPUB (`p.ind`, `.lead-sc`) y el DOCX (`firstLine`, `smallCaps`).
- En el motor van como campos calculados del estilo (`BookStyleDefinition.textIndent`, `leadSmallCaps`, nunca guardados): `effectiveStyle()` los añade, el medidor y BookPage los reciben (la colocación lleva `textIndentMm`/`leadSmallCaps`). `textBlockCss` quita la sangría en la continuación de un párrafo partido; `textBlockInnerHtml` envuelve las versalitas (`wrapLeadingWords`, tramo a tramo para no romper `<em>`/`<strong>`).
- **Raya de diálogo**: `renderInlineHtml` pone cada palabra con «—» en un `<span>` sin corte («—dijo», «Tomás—.» no quedan solas a final o principio de renglón). El medidor usa siempre ese HTML cuando hay rayas.

### Integridad de datos (`connection.ts`, `db-files.ts`, `media-trash.ts`)

sql.js trabaja en memoria y vuelca la BD entera a `{userData}/midoo-books.db`. Garantías:

- **Escritura atómica**: temporal en la misma carpeta + `fsync` + `rename` (con reintentos si Windows tiene el archivo bloqueado). Un cierre brusco deja el archivo anterior intacto; los temporales huérfanos se borran al arrancar.
- **Creación por lotes**: `blocks:createMany` crea varios bloques en una transacción y un solo viaje por IPC (importar Markdown, plantillas, duplicar sección). Si uno falla, no se crea ninguno.
- **Escrituras agrupadas**: `persist()` marca cambios y escribe a los ~250 ms; `flushDatabase()` escribe ya. Si falla se reintenta cada 2 s y la UI muestra un aviso (`db:saveStatus`). Al salir, si no se puede guardar, se pregunta antes de cerrar.
- **Claves foráneas activas** (`PRAGMA foreign_keys = ON`): borrar un libro borra en cascada secciones, bloques, maqueta, assets y exportaciones. `Database.export()` de sql.js cierra y reabre la BD y los PRAGMA vuelven a su valor por defecto: se reactivan tras cada export.
- **Migraciones**: cada una en su transacción, con las claves desactivadas (varias recrean tablas y un `DROP` con claves activas borraría los hijos). Antes de migrar se copia el archivo. v15 limpió las filas huérfanas de borrados anteriores.
- **Apertura segura**: `quick_check` y comprobación de que es una BD de MIDOO y no de una versión más nueva. Si falla, `main/index.ts` explica el problema y ofrece restaurar la copia válida más reciente (el archivo dañado se conserva como `midoo-books.db.danada-<fecha>`), abrir la carpeta o salir. No hay «modo degradado».
- **Copias en `{userData}/backups`**: `diaria-AAAA-MM-DD.db` (7), `antes-de-migrar-vN-…` (3), `antes-de-borrar-…` antes de eliminar un libro (5), `antes-de-restaurar-…` (3) y `manual-…` (10). Restaurar valida la copia y guarda antes el estado actual. UI: Biblioteca → «Copias de seguridad».
- **Papelera de medios** (`{userData}/trash`, 30 días): al borrar un libro o una imagen los archivos se mueven allí; tras restaurar una copia se recuperan los que falten.
- Varias escrituras relacionadas van en `transaction()` (crear libro + maqueta, reordenar).

---

## 6. Sistema de estilos editoriales

Los estilos viven en `layout_settings.styles_json` como un `BookStyleMap` JSON serializado.

### Roles tipográficos (`BookStyleRole`)
`TITLE`, `HEADING_1`, `HEADING_2`, `HEADING_3`, `HEADING_4`,
`PARAGRAPH`, `QUOTE`, `CENTERED_PHRASE`, `TOC_ENTRY`,
`CHAPTER_OPENING_LABEL`, `CHAPTER_OPENING_TITLE`,
`BADGE` (Etiqueta «Día N»), `VERSE_TEXT` y `VERSE_REFERENCE` (Cita bíblica), `LIST` (Lista), `CODE` (Código), `CALLOUT` (Caja), `TABLE` (Tabla)

### Propiedades por rol (`BookStyleDefinition`)

| Propiedad | Tipo | Descripción |
|---|---|---|
| `fontSize` | `number` (pt) | Tamaño de fuente |
| `lineHeight` | `number` | Interlineado (factor) |
| `textAlign` | `left\|center\|right\|justify` | Alineación |
| `fontWeight` | `400\|500\|600\|700` | Peso de fuente |
| `fontFamily` | `string \| null` | Familia tipográfica (null = heredar del libro) |
| `letterSpacing` | `number` (em) | Espaciado entre letras |
| `textTransform` | `none\|uppercase\|lowercase\|capitalize` | Transformación de texto |
| `marginTop` | `number` (pt) | Espacio antes del bloque |
| `marginBottom` | `number` (pt) | Espacio después del bloque |
| `color` | `string \| null` | Color del texto |
| `maxWidth` | `number \| null` (%) | Ancho máximo del bloque |

---

## 7. Motor de paginación

El motor (`page-layout-engine.ts`) es TypeScript puro. En el navegador **1 unidad = 1 px CSS a 96 dpi**.

1. **`computeLayoutEngineMetricsForPreviewWidth`** — la caja de texto es exactamente la hoja menos los márgenes (`getEngineContentBoxMm`). Ya no se restan rellenos «de preview». Define `pageBodyHeightUnits`, `pageBodyWidthUnits`, `unitsPerMm`, `contentWidthMm`.
2. **`BrowserPreviewTextMeasurer`** — mide en un elemento oculto del mismo ancho (en mm) y con el mismo CSS que el render (`block-render-css.ts`), incluida la fuente base del libro. Las fuentes propias se cargan antes de medir (`book-fonts.service.ts`). **Caché de mediciones** a nivel de módulo: misma entrada (texto + estilo + banderas) en el mismo entorno (ancho de caja + fuente base + fuentes cargadas) → misma medida, sin volver al DOM. Sirve entre las pasadas del índice y entre paginaciones sucesivas de la vista previa (`clearMeasurementCache()` la vacía).
3. **`buildPaginatedLayout`** — itera bloques, mide alturas, decide saltos y genera `PaginatedBookResult`. Las imágenes en el flujo reciben `imageBox` (mm), calculado con el % de ancho del bloque y la proporción real del asset.
4. **`BookPage.svelte`** (`src/lib/components/book/`) — **único componente que dibuja una página**. Lo usan la vista previa (`BookPagedPreview`, escalada con `transform: scale`) y la ruta `/export-render` que se imprime a PDF. Por eso la vista previa y el PDF son idénticos.

### Invariantes (si se rompen, preview y PDF divergen)
- Todo bloque de texto usa `textBlockCss()` tanto al medir como al pintar.
- Cada bloque va en un envoltorio `display: flow-root` para que los márgenes no colapsen: la suma de alturas medidas es la altura pintada. Con medición real, el hueco entre bloques del motor es 0.
- Cabecera y folio se dibujan dentro de los márgenes y no restan alto a la caja de texto.
- Huérfanas: mínimo 2 líneas de párrafo al pie y 2 al inicio de página.
- Una imagen que no cabe pasa a la página siguiente, salvo que reducida a ≥ 80 % de su alto quepa en el hueco.
- La caja de texto (`.bp-box`) es una columna flex; los bloques no encogen (`flex-shrink: 0`). Un espaciador con `margin-top: auto` antes del primer bloque anclado lo empuja al pie de la caja.
- Etiqueta (`BADGE`) y Cita bíblica (`VERSE`) se pintan con el HTML de `composite-blocks.ts` (CSS en línea) y el motor mide ese mismo HTML (`measureHtml`).
- Guionización: con `LayoutSettings.hyphenate` el motor inserta guiones blandos (U+00AD, patrones de español del paquete `hyphen`) en párrafos, citas y frases centradas ANTES de medir. El CSS usa `hyphens: manual`, así la partición es la misma en todos los sistemas. Si un párrafo se corta en mitad de palabra, el fragmento termina con un guion visible.
- Corte de párrafo entre páginas: el índice de inicio de renglón que da el DOM puede caer un carácter después del guion blando real (el rectángulo del carácter que sigue a un corte con guion se informa a veces en el renglón anterior). `breakCutCandidates()` (`hyphenation.ts`) ajusta el corte al espacio o guion blando válido más cercano; nunca se corta en mitad de una sílaba.
- En `/export-render`, antes de imprimir, `stripUnusedSoftHyphens()` (`soft-hyphen-cleanup.ts`) quita del DOM los guiones blandos que no partieron renglón (miden 0 de ancho), para que no queden en la capa de texto del PDF (búsqueda, copiar/pegar). No mueve ninguna línea: el corte del navegador es voraz. Mide todo primero y escribe después (si se intercalan, el navegador rehace la maqueta del documento en cada nodo).
- Índice: su HTML sale de `toc-html.ts` y el motor lo mide con `measureHtml` (filas de dos renglones incluidas). La primera pasada ya reserva todas las entradas (sin número de página); se repagina hasta que las entradas no cambian y se reutilizan las páginas de la pasada que convergió (normalmente 2 pasadas).

### Reglas especiales de paginación
- `PAGE_BREAK` → nueva página inmediata
- Sección `PART` → una página de composición completa (`syntheticType: 'PART'`, `partData`), sin cabecera ni folio
- Título 2 en una sección con `h2StartsPage` → empieza página nueva (salvo que ya esté arriba)
- `CHAPTER_OPENING`, `TITLE_PAGE` → página dedicada (nueva página antes y después)
- `IMAGE` con `fillPage: true` → página dedicada (ocupa la caja de texto)
- `IMAGE` en sección `COVER` o `BACK_COVER` → fondo a sangre de la página (`coverBackdrop`, 0 unidades de flujo): los textos de la sección se componen encima
- Bloque con «Anclar al pie» (`metadataJson.placement.anchor = 'bottom'`, `block-placement.ts`) → se coloca al final de la caja de texto; lo siguiente empieza en página nueva. No se parte (un párrafo anclado va entero)
- `BADGE` → como un título: no se queda solo al pie (keep-with-next). «{n}» en su texto se sustituye por 1, 2, 3… en orden de lectura antes de medir (`applyBadgeNumbering`; también en EPUB/DOCX/Markdown)
- Una sección nueva reutiliza la página vacía que dejó abierta una portadilla o apertura (no crea un blanco de más)
- `IMAGE` con `fillPage` + `bleed` → hoja completa a sangre
- `CHAPTER_OPENING` con `bleed` → ilustración a sangre; el texto superpuesto queda dentro de la caja de texto
- `CHAPTER_OPENING.startOn` = `left` | `right` → la apertura cae en página par/impar (se inserta un blanco si hace falta). Si es el primer bloque de la sección, manda sobre «Iniciar en página derecha»
- `SEPARATOR` → alto fijo según ornamento (`separator-content.ts`: línea, rombo, floritura, asterismo, puntos, espacio); SVG propios
- `IMAGE` en el flujo → ancho `widthPercent` (100/75/50/33 % de la columna), alto según proporción
- `CALLOUT` → no se parte si cabe en una página (pasa entera a la siguiente); si es más alta que una página, se parte entre partes (párrafo, lista, código) y la etiqueta va solo en el primer trozo (`calloutRange`).
- `TABLE` → hasta 6 filas no se parte; más larga, se parte por filas (2+ por trozo) repitiendo la cabecera; el pie va en el último trozo (`tableRange`). Ambos se miden con `measureHtmlParts` sobre el mismo HTML que se pinta.
- `CODE` → el motor mide cada renglón (`measureHtmlParts`, mismo HTML que se pinta) y el marco de la caja. Hasta `keepTogetherLines` renglones (24 por defecto) no se parte: si no cabe, pasa entero a la página siguiente. Más largo, se parte por renglones con al menos 3 a cada lado (`codeRange`); cada trozo es una caja propia, con esquinas redondeadas solo en los extremos reales. El cuerpo ajustado al ancho va en la colocación (`codeFontPt`) para que medida y render coincidan.
- `LIST` → se parte entre páginas por elementos, nunca dentro de uno (`listRange` en la colocación). El HTML sale de `list-html.ts` y el motor mide cada elemento con `measureHtml` y suma separación y márgenes del rol «Lista» (el superior solo en el trozo que empieza la lista, el inferior en el que la termina). No deja un solo elemento al pie si la lista es larga, y un título anterior no se queda solo (keep-with-next con los dos primeros elementos).

### Cabecera y folio (`page-furniture.ts`)
- `footerConfigJson`: `folioStyle` (`plain` 7 · `dashes` — 7 — · `dots` · 7 · · `brackets` [ 7 ]) y `position` (`center` | `outside`).
- `headerConfigJson`: `content` (`section` | `book` | `alternate`: libro en pares, capítulo en impares | `label-title`: etiqueta de la sección a un lado y nombre al otro, «ANEXO A | Solucionario de retos»), `position`, `uppercase`, `hideOnFirstPage` (sin cabecera en la primera página de cada sección).

### Índice (`toc-generation.ts`, `toc-html.ts`)
- Tres niveles: Partes (versalitas en color de acento con filete), secciones y Títulos 2. `tocConfigJson.headings` = `none` | `marked` (solo los bloques con «Incluir en índice») | `all`; la sección puede excluir los suyos (`tocHeadings`). `labelColumn` pone «Capítulo 9» en una columna propia y el nombre alineado al lado (si ocupa dos renglones, el segundo sigue alineado).
- Se mide con el mismo HTML que se pinta; el número de página de cada Título 2 sale de la colocación de su bloque.
- `footerConfigJson.ornament` (`none` | `laurel` | `flourish` | `diamond` | `asterism` | `dots`): ornamento centrado en el pie de cada página de texto (no en portada, contraportada ni blancos). Con folio, el número baja bajo el ornamento. Va en `PageEditorialFrame.footerOrnament`.
- No se dibujan en páginas de composición completa (aperturas, imágenes a página completa, portada).

### Fondo de página y ajustes por sección (`page-decoration.ts`)
- `layout_settings.page_background_json` (migración v14): `kind` = `none` | `paper` (color) | `grid` (papel con cuadrícula vectorial de 5 mm) | `image` (asset del libro), `color`, `assetId`, `opacity`, `skipFullPage`.
- Se dibuja debajo de todo y a sangre (`.bp-pagebg`), también en blancos editoriales. No afecta a la paginación ni se exporta al EPUB.
- `DocumentSection.settingsJson`: `pageBackground: 'none'` quita el fondo en esa sección; `textTone: 'light'` pone el texto claro con sombra suave (portadas sobre imagen oscura). `RenderedPage.primarySectionSettingsJson` lo lleva hasta `BookPage`.

### Plantillas (`book-templates.ts`)
- «Novela ilustrada» y «Devocional»: maqueta + estilos (`layout()`) y esqueleto de secciones/bloques (`scaffold()`). `book-templates.service.ts` las aplica con los servicios normales: al crear un libro (diseño + contenido) o desde Maqueta (solo diseño).
- «Novela» (`novelLayout(format)`): solo texto. EB Garamond (incluida), sangría ≈ 1,2 em sin espacio entre párrafos, versalitas al empezar capítulo, título de capítulo centrado y bajado a ~26 % de la caja («Capítulo 3 — Nombre» partido sin filete), separador «⁂», cabecera alterna libro/capítulo sin la primera página, sin folio en preliminares. Formatos 5,5 × 8,5, 5 × 8, 6 × 9 in y A5. Los márgenes de estilo admiten hasta 240 pt (antes 72) para la apertura baja.
- «Libro técnico» (`technicalLayout(format)`): el diseño de PostgreSQL Functions — Source Serif 4 / Inter / JetBrains Mono, código oscuro, 9 tipos de caja («EN LA PLANTA»), títulos partidos con filete, índice de dos niveles con columna de etiqueta, cabecera «etiqueta | título» sin la primera página, figuras numeradas por capítulo, píldora de nivel petróleo. **Familias de formato** (`formats`): 7 × 10 in (márgenes de la referencia), 6 × 9 in y A5 (márgenes espejo); los cuerpos se escalan con el del texto (10,3 / 9,8 / 9,5 pt). El formato se elige al crear el libro, al aplicar el diseño en Maqueta o al importar un proyecto.
- **Fuentes de plantilla** (`fonts`): archivos de `content/fonts/` (OFL, con sus licencias; van en `extraResources`). `templates:importFonts` los añade al libro sin duplicar.
- `components_config.headings`: estilo tal cual / partido, color de etiqueta y **filete opcional** (`rule`); se controla en Maqueta → Cajas, tablas y figuras.
- Con el estilo de títulos «partido», un Título 1 sin etiqueta que abre su sección («Sobre el autor») lleva el filete (`splitTitleParts`, la misma decisión en el motor y en BookPage). La letra de derechos (`styleVariant: 'rights'`) va al 80 % del cuerpo.

### PDF de impresión con sangrado
Con `bleedMm` > 0 y formato `print`, cada hoja del PDF mide `ancho + sangrado` × `alto + 2 × sangrado` (sangrado por el corte exterior, arriba y abajo; el lomo no lleva). Es la convención de KDP e IngramSpark para interiores. Las capas a sangre de `BookPage` se extienden por esa zona; el resto del contenido conserva su posición respecto al corte. El PDF de pantalla siempre sale al tamaño de corte.
- `keepTogether`, `pageBreakBefore`, `pageBreakAfter` → controlables por bloque

---

## 8. Sistema de exportación

### Formatos disponibles

| Formato | Motor | Descripción |
|---|---|---|
| **PDF Pantalla** | `printToPDF` + BrowserWindow oculto | Dimensiones configuradas por CSS `@page`, RGB, optimizado para pantalla |
| **PDF Impresión** | `printToPDF` + BrowserWindow oculto | Mismo motor, orientado a formato físico del libro |
| **EPUB** | `jszip` | EPUB 3 reflowable con NCX EPUB 2. **Diseño del libro** (`epub-design.ts`): estilos de rol en `em` relativos al párrafo (alineación, interlineado, márgenes, tamaños, color, mayúsculas), sangría y versalitas, títulos partidos, pies de figura, portadilla, ilustraciones a página completa en página propia, guionización del lector si el libro la usa; la apertura baja se limita a 4 em. **Estructura**: `epub:type` en `<body>` (frontmatter/bodymatter/backmatter + tipo), `landmarks`, `lang`/`xml:lang`, índice enlazado en la sección Índice. **Metadatos** (`epub-metadata.ts`): `urn:isbn` o `urn:uuid`, título y subtítulo, autor (`aut`), editorial, fecha, descripción, palabras clave, ISBN impreso (`dc:source`), serie (`belongs-to-collection`) y accesibilidad (`accessMode`, `accessModeSufficient`, `accessibilityFeature`, `accessibilityHazard`, `accessibilitySummary` generado o propio; sin declarar conformidad). Portada declarada (`cover-image` + `<meta name="cover">`): si el libro tiene sección Portada se usa su captura en JPG (imagen + texto, 2560 px de alto) y esa sección no va como página HTML; si no, `book.coverAssetId`. TOC navegable anidado (Parte → capítulo → Título 2, anclas `h-<id>`), páginas de Parte, imágenes (incluida la de apertura de capítulo) y fuentes propias embebidas. Etiquetas y citas bíblicas con clases `.badge` / `.verse` |
| **DOCX** | `docx` | Word compatible. Estilos de párrafo, headings, imágenes embebidas |
| **Markdown** | Serialización pura JS | Frontmatter YAML, un archivo con todas las secciones |

### Flujo PDF (export-render)
```
exportPdf(bookId, format)
  → createExportJob (status: pending)
  → IPC exports:renderPdf            (el main construye la URL con ui-origin.ts; ignora baseUrl)
      → BrowserWindow oculto carga /export-render/[bookId]?format=screen|print
      → Espera window.__exportReady → { ok, pages, widthMm, heightMm }
        (layout pintado + fuentes cargadas + imágenes decodificadas + guiones blandos sin usar quitados;
         límite = 60 s + 25 ms por bloque, máx. 15 min — electron/lib/export-timeout.ts)
      → win.show() off-screen (activa GPU compositor)
      → printToPDF({ preferCSSPageSize: true, margins: 0, printBackground: true,
                    generateTaggedPDF: true, generateDocumentOutline: true })
        (sin preferCSSPageSize Chromium ignora @page y saca tamaño Carta;
         el panel de marcadores sale de los h1–h6 y necesita el PDF etiquetado: ~+5 s y +2 MB en 650 pp)
      → applyPdfMetadata (pdf-lib, electron/lib/pdf-metadata.ts): título, autor, tema,
        palabras clave, idioma del catálogo, Creator «MIDOO Books»; si falla se guarda el PDF tal cual
      → win.destroy() en finally
  → IPC exports:saveFile (dialog nativo)
  → updateExportJob (status: completed, outputPath)
```


### Portadas (Fase 7)
- **Portada como imagen** (`electron/ipc/handlers/covers.handlers.ts`, `covers:renderJpeg`): `/export-render/<id>?only=cover&px=N` pinta solo la primera sección Portada, escalada al alto pedido, en `.cover-shot`. Una ventana offscreen de 600 × 600 la captura por teselas (desplazando `.cover-shot`) y las cose con `nativeImage.createFromBitmap` → JPEG. Es el mismo `BookPage` que el PDF y no depende del tamaño de la pantalla. Usos: portada para la tienda (2560 px, KDP recomienda 1600 × 2560), `cover-image` del EPUB y miniatura de la Biblioteca.
- **Miniatura** (`covers:thumbnail`): `media/cover-thumb.jpg` (480 px) del libro; se regenera si es más vieja que el `updated_at` del libro, la maqueta, la sección Portada o sus bloques. Cola de una a la vez. Sin sección Portada: el asset `coverAssetId`.
- **Posición del texto y velo** (`page-decoration.ts`): en Portada/Contraportada, `coverTextPosition` (`top` | `center` | `bottom`) y `coverScrim` (`none` | `top` | `bottom` | `full`, degradado oscuro a sangre para leer texto sobre fotos). Inspector de la sección en Contenido.
- **Cubierta de impresión KDP** (`print-cover.ts`, `PrintCoverSheet.svelte`, ruta `/cover-render/<id>?paper=`, `covers:renderPrintPdf`): una hoja contraportada + lomo + portada con sangrado de 0,125 in. Lomo = páginas del interior (sin Portada ni Contraportada, redondeadas a par) × grosor del papel (blanco 0,002252 in, crema 0,0025, color estándar 0,002252, premium 0,002347). Texto del lomo (título · autor, vertical) solo con ≥ 80 páginas y si cabe a ≥ 7 pt con 1,6 mm de margen; color del lomo tomado del borde de la imagen de portada. Avisos: < 24 páginas, texto fuera de la zona segura (3,2 mm), tinta en la zona del código de barras (2 × 1,2 in a 0,25 in del lomo y del corte; se mide la tinta real: rectángulos de texto e imágenes). Vista previa con guías en Exportar → Portadas (el iframe no sirve: Electron no inyecta el preload en subframes).
- **Interior para KDP**: `exports:renderPdf` con `interior: true` añade `&interior=1` y quita Portada/Contraportada del PDF de impresión (opción activada por defecto en Exportar).
- El PDF de la cubierta es RGB (Chromium); KDP lo acepta, aunque recomienda CMYK.

---

## 9. Protocolos propios

### 9.1 `app://midoo/` — UI en producción

En producción (o con `MIDOO_LOAD_BUILD=1`) la ventana carga `app://midoo/` en lugar de
`loadFile('build/index.html')`. El fallback SPA de adapter-static (`build/200.html`) usa
rutas absolutas (`/_app/...`) que bajo `file://` apuntan a la raíz del disco y dejaban la
ventana en blanco.

En desarrollo (sin empaquetar) el main comprueba al arrancar si Vite responde en
`http://localhost:5178`. Si no responde y existe `build/`, pasa a `app://midoo/` (`forceBuildUi`,
título «MIDOO Books — build del …»). Si tampoco hay build, muestra una página local de espera
y reintenta cada 2 s hasta que Vite arranca (`electron/main/ui-origin.ts`, `index.ts`).

- Implementado en `electron/main/app-protocol.ts` (`registerAppProtocol`, `resolveAppRequest`).
- Archivos existentes en `build/` → se sirven tal cual (MIME por extensión, lectura desde ASAR).
- Rutas sin extensión (`/library`, `/books/{id}/content`, recargas) → `200.html`; el router de SvelteKit resuelve en cliente.
- Recursos con extensión inexistentes → 404. Intentos de salir de `build/` → 403.
- `window.location.origin` es `app://midoo`, base estable para la ruta `export-render`.
- `protocol.registerSchemesAsPrivileged` solo admite UNA llamada: todos los esquemas se declaran juntos en `electron/main/index.ts`.

### 9.2 `midoo-media://` — media local

Las imágenes y fuentes del libro se sirven con un protocolo personalizado de Electron:

```
midoo-media://r/{bookId}/{storagePath}
```

- Registrado en `register-media-protocol.ts` antes de que `ready-to-show` se dispare.
- Permite usar las imágenes en el renderer (preview, inspector) y en la ruta de export-render con `fetch()`.
- Archivos en disco: `{userData}/books/{bookId}/media/`.
- Las respuestas llevan `Access-Control-Allow-Origin: *` porque la UI descarga las fuentes con `fetch()` para registrarlas con `FontFace`.

### 9.3 Fuentes propias del libro

- Se importan desde **Estilos → Fuentes del libro** (`.ttf`, `.otf`, `.woff`, `.woff2`) como assets de tipo `font` (migración v12: `font_family`, `font_weight`, `font_style`).
- Familia, peso y estilo se leen de las tablas `name`/`OS/2` — TTF/OTF directo, WOFF descomprimiendo cada tabla con zlib y WOFF2 descomprimiendo el flujo brotli (`electron/lib/font-metadata.ts`). Sin nombre tipográfico (ID 16), se quita el peso del nombre heredado («Source Serif 4 SemiBold» → «Source Serif 4»). Si el archivo no se puede leer, se deduce del nombre del archivo, incluida la convención fontsource (`source-serif-4-latin-700-italic.woff`). La familia es editable.
- `ensureBookFontsLoaded(bookId)` las registra con `FontFace` antes de medir, en la vista previa y en `/export-render`. Chromium las incrusta en el PDF; el EPUB las copia a `OEBPS/fonts/` con `@font-face`.
- La **fuente base del libro** es `LayoutSettings.bodyFontFamily`; los estilos con `fontFamily = null` la heredan.
- `assets:importPaths` y `templates:importFonts` no duplican una fuente que el libro ya tiene (misma familia, peso y estilo): así `latin` y `latin-ext` del mismo peso no se pisan (las caras `latin-ext` no traen el ASCII).

---

## 10. Reglas de desacoplamiento

Estas reglas son **no negociables**.

| Capa | Puede importar | NO puede importar |
|---|---|---|
| **Core Editorial** (`src/lib/core/`) | stdlib TS, librerías puras | `fs`, `path`, `electron`, `sql.js`, `svelte`, `$app/*` |
| **App Shell** (`src/routes/`, `src/lib/services/`) | `src/lib/core/`, SvelteKit, `IPlatformAdapter` | `sql.js`, módulos Node.js nativos, `electron` directo |
| **Persistencia** (`src/lib/persistence/`) | `src/lib/core/`, interfaces | SvelteKit `$app/*`, componentes `.svelte` |
| **Electron main** (`electron/`) | `electron`, `sql.js`, `fs`, dominio de `src/lib/core/` | Svelte, SvelteKit, `$app/*` |

---

## 11. Roadmap

### ✅ Completado

**Infraestructura**
- Proyecto Electron + SvelteKit + TypeScript
- sql.js SQLite con migraciones versionadas
- contextBridge (preload) + IPC handlers completos
- Protocolo `midoo-media://` para assets locales
- Build con esbuild + electron-builder

**Módulos de la app**
- `Biblioteca` — listado, creación y gestión de libros
- `Contenido` — editor de secciones y bloques con inspector lateral
  - Todos los tipos de bloque incluyendo `CHAPTER_OPENING` y `TITLE_PAGE`
  - Drag & drop para reordenar secciones y bloques
  - Importación desde Markdown (sección individual o libro completo)
  - Comando `/` para insertar bloques desde el editor inline
- `Assets` — importación, visualización y gestión de imágenes
- `Estilos` — configuración de roles tipográficos (fontSize, fontFamily, textTransform, etc.)
- `Maqueta` — formato físico de página, márgenes, numeración, TOC, cabecera/pie
- `Vista Previa` — preview paginado a dimensiones físicas reales con zoom interactivo
- `Exportar` — 5 formatos (PDF pantalla, PDF impresión, EPUB, DOCX, Markdown) con historial

**Motor editorial**
- Motor de paginación propio con medición DOM
- Zoom de vista previa con `transform: scale()` — 85% por defecto, ajustable
- Sincronización automática de preview al navegar desde cualquier módulo

---

### 🔄 En progreso / Mejoras pendientes

- **Fidelidad preview→PDF**: los `PREVIEW_FLOW_PAD_*` añaden padding extra en la vista previa que no existe en el PDF. Reducirlos mejoraría la correspondencia.
- **Medición por fuente**: el `BrowserPreviewTextMeasurer` usa Georgia como fuente base. Si se configura Courier u otra fuente en el rol, las métricas de paginación son aproximadas.

---

### 🗓️ Próximas fases

**Fase A — Diseño de página avanzado**
- Opción C ampliada: plantillas de sección con slots de posición libre (libre-canvas ligero)
- Fondo de imagen distinto por sección (hoy: fondo del libro + quitarlo por sección)
- Marcas de corte y PDF/X para imprenta tradicional (el sangrado ya está en el PDF de impresión)

**Fase B — Distribución multiplataforma**
- Build `.dmg` (macOS) con notarización Apple
- Build `.AppImage` / `.deb` (Linux)
- CI/CD con GitHub Actions (matrix: windows-latest, macos-latest, ubuntu-latest)
- Auto-update vía `electron-updater`

**Fase C — Colaboración y portabilidad**
- Exportar/importar proyecto como `.midoo` (zip con SQLite + assets)
- Historial de versiones simplificado (snapshot por guardado)
- Modo web (SvelteKit puro con File System Access API para demo/colaboración)

**Fase D — Capacidades editoriales avanzadas**
- Plantillas guardadas por el usuario (hoy: «Novela ilustrada» y «Devocional» integradas)
- Estilos de párrafo adicionales: letra capital, verso/poesía, nota al pie
- Generación de ISBN/barcode embebible en contraportada (hoy se reserva la zona y KDP lo coloca)
- Preflight report para PDF de imprenta

---

## 12. Estado actual (2026-05-30)

| Módulo | Estado | Notas |
|---|---|---|
| Electron + SvelteKit | ✅ Funcionando | Puerto 5178, build con esbuild |
| sql.js SQLite | ✅ Funcionando | Migraciones v1–v14 |
| Biblioteca (CRUD libros) | ✅ Funcionando | |
| Editor de contenido | ✅ Funcionando | 14 tipos de bloque (incl. Etiqueta y Cita bíblica) |
| Assets | ✅ Funcionando | Protocolo midoo-media:// |
| Estilos editoriales | ✅ Funcionando | fontFamily, textTransform incluidos |
| Maqueta (layout) | ✅ Funcionando | Preset A5/Trade/Carta/A4 + personalizado |
| Vista previa paginada | ✅ Funcionando | Zoom físico 40%–150% |
| Exportación PDF | ✅ Funcionando | printToPDF vía export-render |
| Exportación EPUB | ✅ Funcionando | EPUB3 + NCX, imágenes embebidas |
| Exportación DOCX | ✅ Funcionando | Packer.toBlob() (renderer-compatible) |
| Exportación Markdown | ✅ Funcionando | Frontmatter YAML |
| Bloque TITLE_PAGE | ✅ Funcionando | 5 slots posicionados |
| Mac / Linux builds | ❌ Pendiente | Fase B |
| Auto-update | ❌ Pendiente | Fase B |
| Plantillas de libro | ✅ Funcionando | Novela ilustrada y Devocional (al crear o desde Maqueta) |
