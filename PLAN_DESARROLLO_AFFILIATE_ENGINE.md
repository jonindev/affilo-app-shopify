# Plan de Desarrollo: Shopify Affiliate & Commission Engine

Este documento detalla la hoja de ruta técnica para la implementación del MVP de la aplicación de afiliados, siguiendo los estándares de arquitectura moderna de Shopify (2026).

## 1. Fase de Inicialización y Configuración del Entorno
**Objetivo:** Establecer la base técnica sólida con TypeScript y React Router.

1.  **Creación del Proyecto:**
    *   Utilizar el template oficial de Shopify: `npm init @shopify/app@latest`.
    *   Seleccionar el stack: **React Router** (Remix-based) y **TypeScript**.
    *   Configurar **Prisma** con el schema inicial para SQLite.
2.  **Modelado de Datos (Prisma Schema):**
    *   `Shop`: Almacenamiento de datos de la tienda y configuración del plan de facturación.
    *   `Affiliate`: `id` (String único), `name`, `commissionPercentage`, `shopId`.
    *   `ReferralEvent`: `id`, `affiliateId`, `orderId`, `totalAmount`, `appCommission` (5%), `affiliateCommission`, `status` (pending/processed).
3.  **Configuración de Shopify App Bridge:**
    *   Asegurar que la navegación y el estado de la sesión estén sincronizados entre el Admin de Shopify y el Iframe de la app.

## 2. Fase de Facturación (Billing API Strategy)
**Objetivo:** Garantizar la monetización desde la instalación.

1.  **Suscripción con Capped Amount:**
    *   Implementar la lógica de redirección post-instalación para solicitar un `AppSubscription` de tipo `Usage-based`.
    *   Configurar un `Capped Amount` (ej: $100 USD) para permitir cargos recurrentes por uso.
2.  **Validación de Suscripción:**
    *   Middleware para verificar que el merchant tenga una suscripción activa antes de acceder al dashboard.

## 3. Fase de Captura de Tráfico y Web Pixel (Tracking)
**Objetivo:** Implementar el rastreo sin usar ScriptTags legados.

1.  **Detección de Referencia (Client-side):**
    *   Implementar una lógica en el frontend del storefront (vía App Proxy o directamente si es posible, aunque el requerimiento pide Web Pixel para la conversión).
    *   *Nota Arquitectónica:* El parámetro `?ref=` debe persistirse en `localStorage` o `sessionStorage` para ser recuperado por el Web Pixel.
2.  **Extensión de Web Pixel:**
    *   Crear una extensión de tipo `Web Pixel` usando `shopify generate extension`.
    *   Suscribirse al evento `checkout_completed`.
    *   **Lógica del Píxel:**
        *   Extraer el `ref_id` persistido en la sesión.
        *   Obtener el `order_id` y `total_price` del payload del evento.
        *   Enviar un `fetch` asíncrono al endpoint del backend de la app con los datos de la conversión.

## 4. Fase de Backend y Procesamiento de Comisiones
**Objetivo:** Procesar conversiones de forma segura y generar cargos de uso.

1.  **Endpoint de Recepción (Web Pixel Webhook/Action):**
    *   Crear una ruta en React Router (Remix Action) para recibir los datos del píxel.
    *   **Seguridad:** Validar que la petición provenga del entorno de Shopify (firmas HMAC si aplica o validación de dominio).
2.  **Cálculo e Idempotencia:**
    *   Verificar si el `orderId` ya fue procesado para evitar cobros dobles.
    *   Calcular el 5% de tarifa de servicio (App) y el % configurado para el afiliado.
3.  **Integración con Shopify Billing API:**
    *   Ejecutar la mutación GraphQL `appUsageRecordCreate`.
    *   Manejar errores de "Capped Amount" excedido y notificar al merchant.

## 5. Fase de Interfaz de Administrador (Polaris)
**Objetivo:** Dashboard intuitivo y gestión de afiliados.

1.  **CRUD de Afiliados:**
    *   Tabla con búsqueda y filtros.
    *   Formulario de creación con validación de identificador único.
2.  **Dashboard de Métricas:**
    *   Uso de componentes `IndexTable` y `EmptyState` de Polaris.
    *   Cálculos agregados desde la base de datos (Prisma `$queryRaw` o `aggregate`).

## 6. Fase de Excelencia Técnica (Requerimientos Senior)
1.  **Manejo de Throttling:**
    *   Implementar una cola de procesamiento (ej: `bottleneck` o lógica de reintentos con exponencial backoff) para las llamadas a la API GraphQL de Shopify.
2.  **Sanitización y Validación:**
    *   Uso de `zod` para validación de esquemas en todos los inputs y payloads de API.

## 7. Fase de Documentación y Sustentación (README)
**Objetivo:** Cumplir con la sección 3.E y 5 del documento.

1.  **Estrategia DevOps:**
    *   Documentar el uso de Docker para consistencia entre entornos.
    *   Diseñar un pipeline de GitHub Actions: `Lint -> Test -> Build -> Deploy`.
2.  **Escalabilidad:**
    *   Explicar la transición a **PostgreSQL** para alta concurrencia.
    *   Sugerir el uso de **Redis** para caching de sesiones de tracking y colas de mensajes (BullMQ) para procesar `UsageRecords` de forma asíncrona ante picos de tráfico.

## 8. Entrega Final
1.  **Pruebas End-to-End:** Simular flujo completo: Clic en link -> Compra -> Cargo en Shopify Billing.
2.  **Grabación de Video:** Loom demostrando el flujo funcional y explicando la arquitectura.
