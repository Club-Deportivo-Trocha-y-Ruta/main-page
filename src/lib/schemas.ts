/**
 * Schemas Zod extraídos de content.config.ts para testing independiente.
 * Estos schemas definen la estructura de datos de las Content Collections.
 * content.config.ts importa desde aquí para evitar duplicación.
 */
import { z } from 'astro/zod';

// ============================================================
// SCHEMAS REUTILIZABLES
// ============================================================

export const seoSchema = z
  .object({
    metaTitle: z.string().optional(),
    metaDescription: z.string().max(160).optional(),
    ogImage: z.string().optional(),
  })
  .optional();

export const socialMediaSchema = z
  .object({
    instagram: z.url().optional(),
    facebook: z.url().optional(),
    strava: z.url().optional(),
    youtube: z.url().optional(),
    tiktok: z.url().optional(),
  })
  .optional();

// ============================================================
// SCHEMAS DE COLECCIONES
// ============================================================

export const ridersSchema = z.object({
  name: z.string(),
  photo: z.string(),
  birthDate: z.coerce.date(),
  category: z.enum(['pre-infantil', 'infantil', 'juvenil', 'sub23', 'elite', 'master']),
  ageGroup: z.string().optional(),
  level: z
    .enum(['iniciación', 'formación', 'competición', 'alto-rendimiento'])
    .default('formación'),
  specialty: z.enum(['xco', 'xcm', 'enduro', 'ruta', 'múltiple']).optional(),
  dorsalNumber: z.number().optional(),
  yearJoined: z.number().optional(),
  achievements: z
    .array(
      z.object({
        year: z.number(),
        event: z.string(),
        position: z.number().optional(),
        description: z.string(),
      }),
    )
    .default([]),
  socialMedia: socialMediaSchema,
  program: z.string().optional(),
  active: z.boolean().default(true),
  featured: z.boolean().default(false),
  order: z.number().default(0),
  draft: z.boolean().default(false),
  seo: seoSchema,
});

export const directivosSchema = z.object({
  name: z.string(),
  photo: z.string().optional(),
  role: z.enum([
    'presidente',
    'vicepresidente',
    'secretario',
    'tesorero',
    'fiscal',
    'vocal',
    'entrenador-principal',
    'entrenador',
    'preparador-fisico',
    'mecanico',
    'medico',
    'coordinador',
  ]),
  roleLabel: z.string(),
  bio: z.string().optional(),
  email: z.email().optional(),
  phone: z.string().optional(),
  socialMedia: socialMediaSchema,
  certifications: z.array(z.string()).default([]),
  yearJoined: z.number().optional(),
  active: z.boolean().default(true),
  order: z.number().default(0),
  /**
   * Mismo interruptor que el resto de colecciones: una ficha a medio cargar
   * —o sin autorización de imagen firmada— se guarda sin publicarse. Aditivo:
   * las fichas que no lo declaren siguen siendo publicables.
   */
  draft: z.boolean().default(false),
});

export const newsSchema = z.object({
  title: z.string(),
  /**
   * Acepta fecha sola (`2026-08-02`) u hora completa con offset colombiano
   * (`2026-08-02T18:30:00-05:00`). Google News ordena por frescura usando la
   * marca de tiempo, así que la hora real vale para una crónica publicada el
   * mismo día de la válida; sin ella se asume medianoche de Bogotá.
   * La conversión a ISO con offset vive en `toColombiaIso` (`src/lib/seo.ts`).
   */
  date: z.coerce.date(),
  updatedDate: z.coerce.date().optional(),
  author: z.string().default('Club Trocha y Ruta'),
  category: z.enum(['competencias', 'club', 'entrenamiento', 'comunidad']),
  tags: z.array(z.string()).default([]),
  image: z.string(),
  imageAlt: z.string().optional(),
  excerpt: z.string().max(200),
  featured: z.boolean().default(false),
  draft: z.boolean().default(false),
  relatedEvent: z.string().optional(),
  relatedGallery: z.string().optional(),
  galleryFolder: z.string().optional(),
  galleryImages: z.array(z.string()).default([]),
  imageLayout: z.enum(['cover', 'contain']).optional().default('cover'),
  lineup: z
    .array(
      z.object({
        name: z.string(),
        category: z.string(),
        slug: z.string(),
        image: z.string(),
      }),
    )
    .optional(),
  seo: seoSchema,
});

export const eventsSchema = z.object({
  title: z.string(),
  /**
   * Nombre corto para el riel de la temporada ("Válida VII", "Chequeo").
   * Solo se pinta cuando el año pasa dos veces por la misma ciudad y la ciudad
   * sola ya no dice cuál de las dos fechas es.
   */
  shortName: z.string().optional(),
  date: z.coerce.date(),
  endDate: z.coerce.date().optional(),
  location: z.string(),
  city: z.string().optional(),
  department: z.string().default('Valle del Cauca'),
  mapUrl: z.url().optional(),
  category: z.enum(['xco', 'xcm', 'dh', 'ruta', 'enduro', 'recreativo', 'social', 'entrenamiento']),
  level: z
    .enum(['municipal', 'departamental', 'regional', 'nacional', 'internacional', 'interno'])
    .default('departamental'),
  organizer: z.string().optional(),
  image: z.string().optional(),
  imageAlt: z.string().optional(),
  status: z.enum(['upcoming', 'ongoing', 'past', 'cancelled']).default('upcoming'),
  registrationUrl: z.url().optional(),
  registrationDeadline: z.coerce.date().optional(),
  relatedGallery: z.string().optional(),
  relatedNews: z.array(z.string()).default([]),
  resultsUrl: z.url().optional(),
  featured: z.boolean().default(false),
  draft: z.boolean().default(false),
  seo: seoSchema,
});

export const resultsSchema = z.object({
  event: z.string(),
  eventName: z.string(),
  date: z.coerce.date(),
  category: z.string(),
  positions: z.array(
    z.object({
      position: z.number(),
      rider: z.string().optional(),
      riderName: z.string(),
      time: z.string().optional(),
      points: z.number().optional(),
    }),
  ),
  clubHighlights: z.string().optional(),
  totalParticipants: z.number().optional(),
});

/** Hora del día en 24 horas, `HH:MM`. Ordena y compara como texto. */
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Una sesión de entrenamiento, en datos.
 *
 * El campo `schedule` sigue siendo el horario que lee una familia ("Mar/Jue 4-6
 * PM (salida) · Sáb 7-9 AM"): admite aclaraciones y excepciones que ningún
 * schema captura. `sessions` es su versión maquinable, y existe para lo que el
 * texto libre no puede resolver bien: saber qué sesión viene ahora.
 *
 * El día va en inglés porque es un identificador, no un texto visible: los
 * nombres en español viven en `WEEK_DAY_LABELS` (`src/lib/programs.ts`), del
 * lado de la interfaz.
 */
export const programSessionSchema = z
  .object({
    day: z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']),
    start: z.string().regex(TIME_OF_DAY, 'Hora en formato HH:MM de 24 horas'),
    end: z.string().regex(TIME_OF_DAY, 'Hora en formato HH:MM de 24 horas'),
    /** Dónde se encuentra el grupo, cuando la sesión no es en el sitio de siempre. */
    place: z.string().optional(),
  })
  .refine((session) => session.end > session.start, {
    message: 'La sesión tiene que terminar después de empezar',
    path: ['end'],
  });

export const programsSchema = z.object({
  title: z.string(),
  subtitle: z.string().optional(),
  /**
   * Promesa del programa en una o dos frases: es el texto que se lee en las
   * tarjetas de inicio y en la página de programas. Sin él, la interfaz cae al
   * `subtitle`, que es más corto y no alcanza a explicar la etapa.
   */
  summary: z.string().optional(),
  icon: z.string(),
  image: z.string().optional(),
  ageRange: z.string(),
  ageMin: z.number(),
  ageMax: z.number(),
  targetLevel: z.enum(['iniciación', 'formación', 'competición', 'recreativo']),
  schedule: z.string(),
  /**
   * Opcional a propósito: un programa sin sesiones capturadas se sigue
   * publicando con su `schedule` de texto; `countWeeklySessions()` cuenta los
   * días distintos capturados aquí en vez de volver a parsear el texto.
   */
  sessions: z.array(programSessionSchema).optional(),
  duration: z.string().optional(),
  location: z.string().optional(),
  maxStudents: z.number().optional(),
  requirements: z.array(z.string()),
  equipmentNeeded: z.array(z.string()).default([]),
  objectives: z.array(z.string()).default([]),
  methodology: z.string().optional(),
  enrollmentOpen: z.boolean().default(true),
  monthlyFee: z.string().optional(),
  active: z.boolean().default(true),
  order: z.number(),
  draft: z.boolean().default(false),
  seo: seoSchema,
});

export const sponsorsSchema = z.object({
  name: z.string(),
  logo: z.string(),
  logoLight: z.string().optional(),
  level: z.enum(['principal', 'oficial', 'aliado', 'proveedor']),
  url: z.url().optional(),
  description: z.string().optional(),
  startDate: z.coerce.date().optional(),
  endDate: z.coerce.date().optional(),
  active: z.boolean().default(true),
  order: z.number().default(0),
  draft: z.boolean().default(false),
});

export const gallerySchema = z.object({
  title: z.string(),
  date: z.coerce.date(),
  cover: z.string(),
  coverAlt: z.string().optional(),
  description: z.string().optional(),
  images: z.array(
    z.object({
      src: z.string(),
      alt: z.string(),
      caption: z.string().optional(),
      photographer: z.string().optional(),
    }),
  ),
  videos: z
    .array(
      z.object({
        url: z.url(),
        title: z.string(),
        thumbnail: z.string().optional(),
      }),
    )
    .default([]),
  relatedEvent: z.string().optional(),
  category: z
    .enum(['competencia', 'entrenamiento', 'social', 'institucional'])
    .default('competencia'),
  tags: z.array(z.string()).default([]),
  featured: z.boolean().default(false),
  draft: z.boolean().default(false),
  seo: seoSchema,
});

export const rutasSchema = z.object({
  name: z.string(),
  description: z.string(),
  image: z.string().optional(),
  distance: z.number(),
  elevationGain: z.number(),
  difficulty: z.enum(['facil', 'moderada', 'dificil', 'experto']),
  surface: z.enum(['tierra', 'mixto', 'asfalto', 'técnico']),
  estimatedTime: z.string(),
  startPoint: z.string(),
  endPoint: z.string().optional(),
  city: z.string().default('Yumbo'),
  gpxFile: z.string().optional(),
  stravaRoute: z.url().optional(),
  mapUrl: z.url().optional(),
  suitableFor: z.array(z.enum(['pre-infantil', 'infantil', 'juvenil', 'elite', 'recreativo'])),
  usedInPrograms: z.array(z.string()).default([]),
  active: z.boolean().default(true),
  order: z.number().default(0),
  draft: z.boolean().default(false),
  seo: seoSchema,
});

export const faqsSchema = z.object({
  question: z.string(),
  answer: z.string(),
  category: z
    .enum([
      'general',
      'inscripciones',
      'entrenamiento',
      'competencias',
      'equipamiento',
      'seguridad',
    ])
    .default('general'),
  order: z.number().default(0),
  draft: z.boolean().default(false),
});

/**
 * Copy del selector de edad de `/programas`.
 *
 * Las edades y los tramos se derivan de la colección `programs` (`ageMin`/
 * `ageMax`); lo único que no se puede derivar es cómo se le pregunta la edad a
 * una familia. Ese texto vive aquí para que el club lo edite desde Sveltia sin
 * tocar la plantilla. Si el bloque falta, la página no pinta el selector: no
 * se inventa una pregunta por defecto.
 */
export const agePickerSchema = z
  .object({
    /** Pregunta del `<legend>`: "¿Qué edad tiene tu hijo?". */
    legend: z.string(),
    /** Aclaración de qué hace elegir una edad. */
    hint: z.string().optional(),
    /** Texto de la opción que quita el filtro: "Todas las edades". */
    allLabel: z.string(),
  })
  .optional();

export const pagesSchema = z.object({
  title: z.string(),
  description: z.string().optional(),
  image: z.string().optional(),
  layout: z.enum(['page', 'fullwidth', 'landing']).default('page'),
  showInNav: z.boolean().default(false),
  order: z.number().default(0),
  draft: z.boolean().default(false),
  /** Solo lo usa `src/pages/programas/index.astro` (entrada `programas`). */
  agePicker: agePickerSchema,
  seo: seoSchema,
});

export const socialInitiativesSchema = z.object({
  title: z.string(),
  subtitle: z.string().optional(),
  date: z.coerce.date(),
  endDate: z.coerce.date().optional(),
  type: z.enum(['ambiental', 'formacion', 'recreacion', 'educacion', 'alianza']),
  status: z.enum(['activa', 'completada', 'pausada']).default('completada'),
  recurrent: z.boolean().default(false),
  frequency: z.string().optional(),
  location: z.string().optional(),
  neighborhood: z.string().optional(),
  city: z.string().default('Yumbo'),
  image: z.string(),
  imageAlt: z.string().optional(),
  gallery: z.array(z.string()).default([]),
  impact: z
    .object({
      beneficiaries: z.number().optional(),
      treesPlanted: z.number().optional(),
      volunteersInvolved: z.number().optional(),
      areaRestored: z.string().optional(),
      trainedPeople: z.number().optional(),
      description: z.string().optional(),
    })
    .optional(),
  allies: z.array(z.string()).default([]),
  relatedGallery: z.string().optional(),
  relatedNews: z.array(z.string()).default([]),
  featured: z.boolean().default(false),
  draft: z.boolean().default(false),
  order: z.number().default(0),
  seo: seoSchema,
});

export const speciesSchema = z.object({
  commonName: z.string(),
  scientificName: z.string().optional(),
  category: z.enum(['frutal', 'ornamental', 'nativo', 'maderable']),
  description: z.string(),
  curiosity: z.string().optional(),
  heroImage: z.string(),
  heroImageAlt: z.string(),
  origin: z.string().optional(),
  uses: z.array(z.string()).optional(),
  draft: z.boolean().default(false),
  plural: z.string().optional(),
  feminine: z.boolean().default(false),
  seo: seoSchema,
});

export const treesSchema = z.object({
  species: z.string(),
  scientificName: z.string().optional(),
  plantedDate: z.coerce.date(),
  location: z.string().default('Pista de Ciclomontañismo Carlos Castro'),
  protector: z
    .enum(['llanta-bicicleta', 'llanta-moto', 'piedras', 'otro'])
    .default('llanta-bicicleta'),
  protectorColor: z.string().optional(),
  category: z.enum(['frutal', 'ornamental', 'nativo', 'maderable']).default('nativo'),
  image: z.string(),
  imageAlt: z.string(),
  status: z.enum(['sembrado', 'creciendo', 'floreciendo']).default('sembrado'),
  notes: z.string().optional(),
  donor: z.string().optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  co2EstimateKg: z.number().optional(),
  heightEstimateM: z.number().optional(),
  featured: z.boolean().default(false),
  draft: z.boolean().default(false),
  order: z.number().default(0),
  seo: seoSchema.optional(),
});

// ============================================================
// HITOS DE LA HISTORIA DEL CLUB (línea de tiempo)
// ============================================================

/**
 * Un hito del recorrido del club. `label` no siempre es un año ("La casa",
 * "Hoy"), así que el orden lo manda `order` y no la fecha.
 *
 * `body` admite marcadores `{{clave}}` que se resuelven en build contra las
 * cifras vivas del sitio (ver `renderMilestoneText` en `src/lib/milestones.ts`),
 * para que un dato como el número de árboles no quede congelado en el texto.
 *
 * `image` es el nombre del archivo dentro de `src/assets/images/refresh/`.
 */
export const milestonesSchema = z
  .object({
    label: z.string(),
    title: z.string(),
    body: z.string(),
    icon: z.string().optional(),
    image: z.string().optional(),
    imageAlt: z.string().optional(),
    order: z.number().default(0),
    draft: z.boolean().default(false),
  })
  .refine((data) => !data.image || Boolean(data.imageAlt?.trim()), {
    message: 'imageAlt es obligatorio cuando el hito tiene image',
    path: ['imageAlt'],
  });

// ============================================================
// LA PISTA — OBSTÁCULOS DE LA PISTA CARLOS CASTRO
// ============================================================

/**
 * Tipos de obstáculo del trazado. La lista sale del vocabulario que usa el
 * club (docs/07-plan-la-pista.md §3.1); si aparece uno nuevo se agrega aquí,
 * en `obstacleTypeLabels` de `src/lib/la-pista.ts` y en el `select` del CMS.
 */
export const OBSTACLE_TYPES = [
  'cajon-grava',
  'rock-garden',
  'drop',
  'escalon',
  'tabla',
  'doble',
  'peralte',
  'bajada-tecnica',
  'raiz',
] as const;

export const OBSTACLE_LEVELS = ['basico', 'intermedio', 'avanzado'] as const;

/**
 * Una ficha de obstáculo: qué es, qué habilidad entrena y desde qué programa
 * se trabaja. El cuerpo markdown es la capa pedagógica.
 *
 * `sequence` (los fotogramas del flipbook) es **opcional** a propósito, a
 * diferencia de la propuesta original del plan: la lista de obstáculos es un
 * dato que el club puede cargar hoy, mientras que los clips y los
 * consentimientos de imagen de los menores siguen pendientes. Sin `sequence`
 * la ficha se publica sin ilustración, igual que Trocha Verde omite el bloque
 * cuando no hay dato, en vez de bloquear toda la colección.
 */
export const obstaculosSchema = z
  .object({
    name: z.string(),
    type: z.enum(OBSTACLE_TYPES),
    level: z.enum(OBSTACLE_LEVELS),
    summary: z.string().max(180),
    skills: z.array(z.string()).min(1),
    /** Slugs de la colección `programs`; `programsUsingTrack()` los valida en build. */
    programs: z.array(z.string()).default([]),
    builtOn: z.coerce.date().optional(),
    builtBy: z.string().optional(),
    /**
     * Foto de la ficha: lo que se ve antes de que exista el flipbook (y lo que
     * ve quien llega con `prefers-reduced-motion`). `sequence` no sirve para
     * esto: exige entre 4 y 16 fotogramas de un clip.
     */
    image: z.string().optional(),
    imageAlt: z.string().optional(),
    sequence: z
      .object({
        /** Carpeta bajo `src/assets/images/la-pista/`. */
        folder: z.string(),
        /** Fotogramas numerados `01..NN`. */
        count: z.number().int().min(4).max(16),
        /** Fotograma visible sin animaciones scroll-driven (1-indexado). */
        poster: z.number().int().min(1).default(1),
        alt: z.string(),
      })
      .refine((seq) => seq.poster <= seq.count, {
        message: 'poster no puede pasarse del número de fotogramas (count)',
        path: ['poster'],
      })
      .optional(),
    /** Clip completo alojado en YouTube; nunca se embebe, solo se enlaza. */
    video: z.object({ url: z.url(), title: z.string() }).optional(),
    /**
     * Dónde está el obstáculo, en coordenadas reales. Es el dato primario: el
     * club lo lee del GPS o del EXIF de una foto, y de aquí salen tanto el
     * marcador del mapa interactivo como su posición sobre el SVG del trazado
     * (`latLonToPercent` en `track-map.ts`).
     */
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    /**
     * Posición del marcador en % del recuadro del trazado. Solo hace falta
     * para un obstáculo sin coordenadas GPS: con `lat`/`lng` se calcula sola.
     */
    map: z
      .object({
        x: z.number().min(0).max(100),
        y: z.number().min(0).max(100),
      })
      .optional(),
    order: z.number().default(0),
    active: z.boolean().default(true),
    draft: z.boolean().default(false),
    seo: seoSchema,
  })
  .refine((data) => !data.image || Boolean(data.imageAlt?.trim()), {
    message: 'imageAlt es obligatorio cuando la ficha tiene image',
    path: ['imageAlt'],
  })
  .refine((data) => (data.lat === undefined) === (data.lng === undefined), {
    message: 'lat y lng van juntos: una coordenada sola no ubica nada',
    path: ['lng'],
  });

// ============================================================
// DATOS DE UNA VÁLIDA CORRIDA EN CASA (`src/data/valida-yumbo-2026/*.json`)
// ============================================================
//
// No son colecciones de contenido: son cuatro JSON que alimentan
// `/copa-valle-yumbo-2026` y que, el lunes después de la válida, edita a mano
// alguien con prisa (o los regenera `scripts/valida-fotos.mjs`). Los tipos
// viven en `src/lib/valida.ts`; aquí van las reglas.
//
// Los schemas validan la FORMA, no la coherencia entre archivos: que un grupo
// de fotos exista, que un id de evento resuelva o que el logo esté en `public/`
// lo revisa `valida-data.test.ts`. La página corre `parse()` en el build, y un
// grupo desconocido no debe tumbar un deploy: `groupPhotos()` ya lo agrupa bajo
// «Otras fotos» para no perder la foto en silencio.

const VALIDA_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Usuario de Instagram sin `@`: letras, números, punto y guion bajo, hasta 30. */
const INSTAGRAM_HANDLE = /^[A-Za-z0-9._]{1,30}$/;
/** Id de foto: va tal cual en la URL y en el nombre del archivo descargado. */
const PHOTO_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

const nonEmpty = z.string().trim().min(1);
/** Enlaces que acaban en un `href`: solo http(s), nunca `javascript:` ni `data:`. */
const webUrl = z.url({ protocol: /^https?$/ });

export const validaEventoSchema = z.object({
  slug: z.string().regex(VALIDA_SLUG),
  /** Mientras es `false`, la página sale con `noindex` y fuera del sitemap. */
  published: z.boolean(),
  /** Id del archivo de `src/content/events/` al que pertenece la página. */
  eventId: nonEmpty,
  nextEventId: nonEmpty.nullable(),
  title: nonEmpty,
  shortTitle: nonEmpty,
  series: nonEmpty,
  edition: nonEmpty,
  date: z.iso.date(),
  venue: z.object({
    name: nonEmpty,
    shortName: nonEmpty,
    address: nonEmpty,
    city: nonEmpty,
    department: nonEmpty,
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
  organizer: nonEmpty,
  host: nonEmpty,
  resultsUrl: webUrl.nullable(),
  /** Clasificación general de la Copa Valle después de esta válida. */
  generalUrl: webUrl.nullish(),
  /** Slug de la crónica en `news`; la página comprueba que resuelva. */
  chronicle: nonEmpty.nullable(),
  /** Slug del álbum en `gallery`; la página comprueba que resuelva. */
  album: nonEmpty.nullable(),
  photographer: z.object({
    name: nonEmpty.nullable(),
    instagram: z.string().regex(INSTAGRAM_HANDLE).nullable(),
    url: webUrl.nullable(),
    /** Logo por tema: rutas públicas (empiezan con `/`) del negro y del blanco. */
    logo: z
      .object({ light: z.string().regex(/^\/\S+$/), dark: z.string().regex(/^\/\S+$/) })
      .nullable()
      .optional(),
  }),
  hero: z.object({
    /** Id de una foto del manifest; sin él, la apertura usa la foto de la pista. */
    photoId: nonEmpty.nullable(),
    alt: nonEmpty,
  }),
  /** Ruta pública (empieza con `/`) de una imagen de 1200×630 para compartir. */
  ogImage: z
    .string()
    .regex(/^\/\S+$/)
    .nullable(),
  institutions: z.array(nonEmpty),
});

export const validaAliadoSchema = z.object({
  id: z.string().regex(VALIDA_SLUG),
  name: nonEmpty,
  role: z.enum(['patrocinio', 'apoyo']),
  tagline: nonEmpty.nullable(),
  instagram: z.string().regex(INSTAGRAM_HANDLE).nullable(),
  url: webUrl.nullable(),
  /** Ruta pública del logo; el test comprueba que el archivo exista. */
  logo: z.string().regex(/^\/images\/\S+$/),
  /** Ancho ÷ alto del logo, lo escribe `scripts/prepare-valida-aliados.mjs`. */
  logoRatio: z.number().positive().nullish(),
});

export const validaAliadosSchema = z.array(validaAliadoSchema);

export const validaFotoGrupoSchema = z.object({
  id: z.string().regex(VALIDA_SLUG),
  label: nonEmpty,
  categories: z.array(nonEmpty),
  description: z.string(),
  /** Texto del chip de filtro («Infantil»); sin él, las categorías o el label. */
  chip: z.string().nullish(),
});

export const validaFotoSchema = z.object({
  id: z.string().regex(PHOTO_ID),
  group: nonEmpty,
  /** Ancho y alto de la versión web, para reservar el espacio (CLS). */
  w: z.number().int().positive(),
  h: z.number().int().positive(),
  /** Hora de captura, ISO local. Sin hora legible el pipeline escribe otra cosa. */
  taken: z.string(),
});

export const validaFotosSchema = z.object({
  /** URL absoluta de la carpeta de medios, sin barra final. */
  base: webUrl,
  generatedAt: z.string().nullable(),
  groups: z.array(validaFotoGrupoSchema).min(1),
  photos: z.array(validaFotoSchema),
});

/** Conteo opcional de la edición 2026: lo que no está en el JSON no se pinta. */
const validaConteo = z.number().int().nonnegative().nullish();

export const validaDatosSchema = z.object({
  source: nonEmpty,
  /** Título del bloque histórico («2022, 2024 y 2025»). */
  historicoTitulo: nonEmpty.nullish(),
  /** Si el total de 2026 queda por debajo, no se publica (`yumbo-en-numeros.md` §8). */
  totalMinimoPublicable: validaConteo,
  historico: z.array(
    z.object({
      id: z.string().regex(VALIDA_SLUG),
      // Un `value` o un `label` en blanco es la forma de apagar una cifra sin
      // borrarla: `historicStats()` la descarta, así que el schema la admite.
      value: z.string(),
      prefix: z.string().nullish(),
      suffix: z.string().nullish(),
      label: z.string(),
      note: z.string().nullish(),
      icon: z.string().regex(/^ph:[a-z0-9]+(?:-[a-z0-9]+)*$/),
    }),
  ),
  edicion2026: z
    .object({
      corredores: validaConteo,
      municipios: validaConteo,
      departamentos: validaConteo,
      categorias: validaConteo,
      mujeres: validaConteo,
      terminaron: validaConteo,
      ninosHasta12: validaConteo,
      clubes: validaConteo,
      fieles33Volvieron: validaConteo,
      podiosClub: validaConteo,
      finalMasAjustado: z.string().nullish(),
    })
    .nullable(),
  /** Promedios por vuelta: solo quienes completaron las vueltas de su categoría. */
  vueltas2026: z
    .object({
      source: nonEmpty,
      categorias: z.array(
        z.object({
          code: z.string().regex(/^[A-Z0-9_]+$/),
          label: nonEmpty,
          vueltas: z.number().int().min(1),
          /** Categoría solo de mujeres: alimenta el top de ellas. Teteros es mixta y no lleva la marca. */
          femenina: z.boolean().optional(),
        }),
      ),
      tiempos: z.array(
        z.object({
          categoria: z.string().regex(/^[A-Z0-9_]+$/),
          puesto: z.number().int().min(1),
          tiempo: z.string().regex(/^(?:\d+:)?\d{1,2}:\d{2}$/),
          nombre: nonEmpty.optional(),
        }),
      ),
    })
    .nullish(),
  /** La cifra que se cuenta sola: «15 segundos por vuelta», con su titular y su explicación. */
  ritmo2026: z
    .object({
      valor: z.number().nonnegative(),
      unidad: nonEmpty,
      titulo: nonEmpty,
      texto: nonEmpty,
    })
    .nullish(),
  /** Competidores por grupo de categorías y la categoría más numerosa. */
  composicion2026: z
    .object({
      nota: nonEmpty.nullish(),
      grupos: z
        .array(
          z.object({
            grupo: nonEmpty,
            /** Rango de edades; vacío cuando el grupo no se define por edad. */
            edad: z.string().nullish(),
            n: z.number().int().nonnegative(),
          }),
        )
        .min(1),
      masNumerosa: z.object({ categoria: nonEmpty, n: z.number().int().positive() }).nullish(),
    })
    .nullish(),
  /** De dónde vinieron: mapa (ruta pública) y municipios por departamento, en el orden de los marcadores. */
  municipios2026: z
    .object({
      mapa: z
        .string()
        .regex(/^\/images\/[\w./-]+\.svg$/, 'ruta pública a un SVG bajo /images')
        .nullish(),
      nota: nonEmpty.nullish(),
      departamentos: z.array(z.object({ nombre: nonEmpty, municipios: z.array(nonEmpty) })).min(1),
    })
    .nullish(),
});

// ============================================================
// PREMIO TROCHA Y RUTA DE ORO (`src/data/premio-oro-2026/premio.json`)
// ============================================================
//
// Votación pública de fin de año: una cuenta de Google = un voto. El JSON
// alimenta la página y, vía `/api/premio-oro/poll.json`, al endpoint PHP que
// guarda los votos (lista cerrada de candidatos y ventana de fechas). Los
// candidatos son menores: el palmarés se transcribe tal cual de las piezas
// aprobadas por el club, sin adornos.

export const premioResultadoSchema = z.object({
  /** Ícono: medalla por metal, `puesto` para otros lugares, `destacado` para la general. */
  medal: z.enum(['oro', 'plata', 'bronce', 'puesto', 'destacado']),
  text: nonEmpty,
});

export const premioCandidatoSchema = z.object({
  /** Va al endpoint y a la base: solo slug, nunca cambia una vez abierta la votación. */
  id: z.string().regex(VALIDA_SLUG).max(48),
  firstName: nonEmpty,
  lastName: nonEmpty,
  /** Cómo se le nombra en botones y mensajes («Votar por …»). */
  shortName: nonEmpty,
  category: nonEmpty,
  /** Archivo en `src/assets/images/premio-oro-2026/`. */
  image: z.string().regex(/^[a-z0-9-]+\.(webp|jpg|png)$/),
  record: z
    .array(z.object({ competition: nonEmpty, results: z.array(premioResultadoSchema).min(1) }))
    .min(1),
});

export const premioSchema = z
  .object({
    slug: z.string().regex(VALIDA_SLUG),
    /** Id de la votación en la base (`premio_votes.poll_id`). */
    pollId: z.string().regex(VALIDA_SLUG).max(32),
    /** Mientras es `false`, la página sale con `noindex` y fuera del sitemap. */
    published: z.boolean(),
    title: nonEmpty,
    tagline: nonEmpty,
    /** ISO 8601 con zona (`-05:00`): el servidor las aplica, la página solo las muestra. */
    opensAt: z.iso.datetime({ offset: true }),
    closesAt: z.iso.datetime({ offset: true }),
    candidates: z.array(premioCandidatoSchema).min(2),
  })
  .refine((p) => Date.parse(p.opensAt) < Date.parse(p.closesAt), {
    message: 'opensAt debe ser anterior a closesAt',
  })
  .refine((p) => new Set(p.candidates.map((c) => c.id)).size === p.candidates.length, {
    message: 'Los ids de candidato deben ser únicos',
  });
