# Shopify Affiliate & Commission Engine (MVP)

Aplicacion Shopify (embedded) para gestionar afiliados, atribuir conversiones via Web Pixel y cobrar comision de uso (5%) al merchant mediante Shopify Billing API.

Este repositorio esta orientado a una prueba tecnica y a ejecucion local.

## 1) Stack tecnico

- Backend/App: `React Router` (Remix-based) + `TypeScript`
- UI Admin: `Shopify Polaris` + `App Bridge`
- ORM/DB: `Prisma` + `SQLite` (local)
- Tracking: `Shopify Web Pixel Extension`
- Billing: `AppSubscription` + `appUsageRecordCreate` (GraphQL Admin API)
- Validacion: `zod`
- Cola/reintentos:
  - `BullMQ + Redis` (si `REDIS_URL` esta configurada)
  - fallback local `Bottleneck` (si no hay Redis)
- Tests: `Vitest`

## 2) Requisitos previos

- Node.js `>=20.19 <22` o `>=22.12` (ver `package.json`)
- npm (incluido con Node.js)
- Cuenta de desarrollo Shopify + app configurada en Partner Dashboard
- Shopify CLI instalada (se instala como dependencia del proyecto)
- Opcional para cola persistente: Redis local o remoto

## 3) Configuracion de entorno local

### 3.1 Instalar dependencias

```bash
npm install
```

### 3.2 Variables de entorno (`.env`)

Este proyecto usa (minimo):

- `DATABASE_URL` (SQLite local)
- `SHOPIFY_API_KEY`
- `SHOPIFY_API_SECRET`
- `SHOPIFY_APP_URL` (URL publica del tunnel de `shopify app dev`)
- `SCOPES`
- `BILLING_CAPPED_AMOUNT_USD`
- `BILLING_STRICT_MODE`
- `REDIS_URL` (opcional, recomendado para cola persistente)

Ejemplo:

```env
DATABASE_URL="file:dev.sqlite"
SCOPES="write_products,write_pixels,read_pixels,read_customer_events"
SHOPIFY_API_KEY="..."
SHOPIFY_API_SECRET="..."
SHOPIFY_APP_URL="https://your-tunnel-url.trycloudflare.com"
BILLING_CAPPED_AMOUNT_USD="500"
BILLING_STRICT_MODE=true
REDIS_URL="redis://localhost:6379"
```

Notas:
- Si `REDIS_URL` no existe, el sistema usa cola en memoria con `Bottleneck`.
- En desarrollo, `BILLING_STRICT_MODE` puede ajustarse segun tu flujo de pruebas.

### 3.3 Preparar base de datos local

```bash
npm run setup
```

Esto ejecuta:
- `prisma generate`
- `prisma migrate deploy`

## 4) Ejecutar la app en local

### 4.1 Iniciar modo desarrollo

```bash
npm run dev
```

La CLI de Shopify:
- Levanta la app local
- Expone un tunnel HTTPS
- Actualiza/usa la configuracion de app indicada por `--config=affilo`

Importante:
- Debes mantener `SHOPIFY_APP_URL` consistente con el tunnel activo para features como pixel/backend callbacks.

### 4.2 Reinicio completo de dev (si el estado local queda inconsistente)

```bash
npm run dev:reset
```

## 5) Ejecutar con Docker (opcional)

### 5.1 Build

```bash
docker build -t affiliate-commission-engine .
```

### 5.2 Run

```bash
docker run --rm -p 3000:3000 --env-file .env affiliate-commission-engine
```

Nota:
- Para Redis persistente debes proveer `REDIS_URL` accesible desde el contenedor.

## 6) Scripts principales

- `npm run dev` - desarrollo con Shopify CLI
- `npm run build` - build de la app
- `npm run start` - ejecutar build server
- `npm run setup` - generar Prisma client + aplicar migraciones
- `npm run lint` - lint
- `npm run typecheck` - typecheck
- `npm run test` - tests (Vitest)

## 7) Arquitectura funcional (MVP)

### 7.0 Diagrama de arquitectura (Mermaid)

```mermaid
flowchart LR
    A[Usuario tienda] -->|Visita con ?ref=CODE| B[Storefront]
    B -->|Eventos page_viewed / checkout_completed| C[Web Pixel Extension]
    C -->|POST attribution/conversion| D[App Backend - React Router]

    subgraph Backend["Affiliate Commission Engine"]
      D --> E[Validacion zod + Origin checks]
      E --> F[Prisma ORM]
      F --> G[(SQLite)]
      E --> H[Referral Usage Queue]
      H -->|Sin REDIS_URL| I[Bottleneck in-process]
      H -->|Con REDIS_URL| J[BullMQ Worker]
      J --> K[(Redis)]
      I --> L[Shopify Admin GraphQL]
      J --> L
      L --> M[Billing API appUsageRecordCreate]
    end

    N[Shopify Admin Embedded App] -->|CRUD afiliados / dashboard| D
```

### 7.1 Afiliados y Dashboard

- CRUD de afiliados en admin embedded
- Metricas agregadas:
  - conversiones
  - ventas referidas
  - comision app (5%)
  - comision afiliado

### 7.2 Tracking

- Pixel captura `page_viewed` y `checkout_completed`
- Atribucion se guarda por `shopId + clientId`
- Conversion reporta `orderId`, `totalAmount`, `affiliateId`/`clientId`

### 7.3 Seguridad y validaciones

- Validacion de payloads con `zod`
- Verificacion de origen para endpoints de tracking
- Validacion de inputs del panel admin con esquemas centralizados

### 7.4 Billing e idempotencia

- `ReferralEvent.orderId` es unico para prevenir doble procesamiento
- Si un evento ya existe, el endpoint responde como idempotente
- Cobro de uso via `appUsageRecordCreate`
- Manejo de errores GraphQL + reintentos con backoff

### 7.5 Cola de procesamiento (Fase 6)

- Con `REDIS_URL`: BullMQ persistente + retries
- Sin `REDIS_URL`: fallback en proceso con Bottleneck

### 7.6 Diagrama de secuencia (Mermaid)

```mermaid
sequenceDiagram
    participant U as Usuario
    participant SF as Storefront
    participant PX as Web Pixel
    participant API as App Backend
    participant DB as Prisma/SQLite
    participant Q as Queue (BullMQ/Bottleneck)
    participant SH as Shopify Billing API

    U->>SF: Navega con ?ref=AFF_CODE
    SF->>PX: page_viewed
    PX->>API: POST /api/tracking/attribution
    API->>API: Validar payload (zod) y origen
    API->>DB: Upsert AffiliatePixelAttribution(shopId, clientId)
    API-->>PX: { accepted: true }

    U->>SF: Completa checkout
    SF->>PX: checkout_completed
    PX->>API: POST /api/tracking/conversion(orderId, totalAmount, clientId/ref)
    API->>API: Validar payload + origin
    API->>DB: Buscar shop + afiliado + orderId

    alt orderId ya existe
        API-->>PX: { accepted: true, idempotent: true }
    else orderId nuevo
        API->>DB: Crear ReferralEvent(PENDING)
        API->>Q: enqueueReferralAppUsage(referralEventId)
        Q->>SH: appUsageRecordCreate (5% app commission)
        SH-->>Q: respuesta GraphQL
        Q->>DB: Update ReferralEvent(PROCESSED/FAILED)
        Q->>DB: Increment Shop.currentUsage (si PROCESSED)
        API-->>PX: { accepted: true, idempotent: false }
    end
```

## 8) Pruebas recomendadas para validar el MVP

## 8.1 Calidad base

```bash
npm run lint
npm run typecheck
npm run test
```

## 8.2 Flujo E2E minimo

1. Instalar app en una tienda de desarrollo
2. Crear afiliado en la pestaña Affiliates
3. Visitar storefront con `?ref=CODIGO_AFILIADO`
4. Completar checkout
5. Verificar en dashboard:
   - conversion registrada
   - comisiones calculadas
6. Verificar en DB:
   - registro en `AffiliatePixelAttribution`
   - `ReferralEvent` con estado esperado

## 8.3 Idempotencia

- Reenviar la misma conversion (`orderId` repetido)
- Esperado:
  - no se duplica `ReferralEvent`
  - no se duplica cobro

## 8.4 Cola persistente

- Configurar `REDIS_URL`
- Disparar varias conversiones concurrentes
- Esperado:
  - jobs encolados
  - retries ante fallos transitorios

## 9) Estructura de carpetas relevante

- `app/routes/` - loaders/actions y UI principal
- `app/server/` - logica de negocio backend
- `app/server/validation/` - esquemas `zod` centralizados
- `extensions/affiliate-web-pixel/` - extension Web Pixel
- `prisma/` - schema y migraciones
- `tests/` - suite de pruebas organizada por dominio

## 10) Troubleshooting

- **Error de billing en dev:** revisa `BILLING_STRICT_MODE` y permisos/scopes.
- **Pixel no registra conversiones:** valida settings del pixel (`backendUrl`, `shopDomain`) y origen.
- **No conecta Redis:** confirma `REDIS_URL` y conectividad desde el proceso.
- **Problemas de tunnel:** reinicia con `npm run dev:reset` y actualiza `SHOPIFY_APP_URL`.

## 11) Architecture Decision Records (ADR)

### ADR-001: Base de datos local con SQLite + Prisma

- **Contexto:** El MVP requiere velocidad de desarrollo local y bajo costo operativo.
- **Decision:** Usar `SQLite` con `Prisma` para almacenamiento local.
- **Consecuencias:**
  - Pros: setup simple, reproducible, sin infraestructura adicional.
  - Contras: no ideal para alta concurrencia en produccion.
  - Mitigacion futura: migrar a PostgreSQL manteniendo modelo Prisma.

### ADR-002: Tracking de conversiones con Web Pixel (no ScriptTag)

- **Contexto:** Requisito explicito de arquitectura moderna Shopify.
- **Decision:** Implementar extension `Web Pixel` y eventos `page_viewed` + `checkout_completed`.
- **Consecuencias:**
  - Pros: alineado a estandar Shopify, mejor compatibilidad a futuro.
  - Contras: mayor cuidado con origenes y propagacion de identificadores.
  - Mitigacion: validacion de origen en backend y atribucion por `clientId`.

### ADR-003: Idempotencia fuerte para eventos de billing

- **Contexto:** Riesgo critico de doble cobro por reintentos/redelivery.
- **Decision:** Hacer `orderId` unico en `ReferralEvent` y usar guardas de estado en procesamiento.
- **Consecuencias:**
  - Pros: evita cobros duplicados y mantiene consistencia.
  - Contras: mayor complejidad en el flujo de retries.
  - Mitigacion: respuesta idempotente explicita y transacciones en actualizaciones.

### ADR-004: Cola hibrida para cobros de uso

- **Contexto:** El MVP debe funcionar en local sin friccion, pero con camino de escalabilidad real.
- **Decision:** Implementar cola hibrida:
  - `BullMQ + Redis` cuando `REDIS_URL` esta disponible.
  - fallback `Bottleneck` en memoria cuando no hay Redis.
- **Consecuencias:**
  - Pros: robustez en produccion y simplicidad en local.
  - Contras: fallback en memoria no persiste reinicios/multi-instancia.
  - Mitigacion: para entornos serios usar `REDIS_URL` obligatoria.

### ADR-005: Validacion centralizada con zod

- **Contexto:** Inputs llegan desde admin embebido y endpoints de tracking.
- **Decision:** Definir esquemas `zod` centralizados en `app/server/validation/`.
- **Consecuencias:**
  - Pros: reglas consistentes, errores predecibles, mas testeable.
  - Contras: disciplina de mantenimiento de esquemas.
  - Mitigacion: cobertura de tests en `tests/server/validation/`.

## 12) Licencia

Este repositorio se distribuye bajo una licencia **no comercial** para evaluacion tecnica.

Ver archivo `LICENSE`.
