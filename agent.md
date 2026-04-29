# Contexto para Agentes de IA: Shopify Affiliate & Commission Engine

Este documento provee un contexto detallado y directrices para los agentes de IA que trabajan en el desarrollo de la aplicación "Shopify Affiliate & Commission Engine". El objetivo es asegurar un desarrollo coherente, robusto, escalable y alineado con los requerimientos del proyecto.

## 1. Visión General del Proyecto

Se requiere construir el MVP de una aplicación de Afiliados para Shopify. La aplicación permitirá a los comerciantes:
*   Crear campañas y gestionar afiliados.
*   Rastrear ventas referidas a través de enlaces de afiliados.
*   Monetizar la infraestructura cobrando al comerciante una comisión (tarifa de servicio del 5%) sobre cada venta referida.

## 2. Stack Tecnológico Obligatorio

*   **Frontend:** React con Polaris y Shopify App Bridge.
*   **Routing:** React Router (basado en Remix).
*   **Lenguaje:** TypeScript.
*   **Base de Datos:** SQLite (para MVP local), con **Prisma** como ORM.
*   **Infraestructura:** Desarrollo Local.

## 3. Requerimientos Funcionales Clave

### A. Panel Administrativo (Merchant Admin)
*   **Dashboard:** Mostrar métricas simples (Ventas referidas totales, Comisiones generadas para la App, Comisiones a pagar a afiliados).
*   **Gestión de Afiliados:** CRUD completo para afiliados, cada uno con un `id` único (ej: `TIENDASMART`).
*   **Configuración de Comisión del Afiliado:** El comerciante define el porcentaje de la venta que se pagará al afiliado.

### B. Captura de Tráfico (Tracking Inicial)
*   Detectar visitas a la tienda a través de enlaces de afiliado (`midominio.com/?ref=AFFILIATE_ID`).
*   Persistir el identificador de afiliado en la sesión del usuario (Client-side, preferiblemente `localStorage` o `sessionStorage`) para su disponibilidad durante la compra.

### C. Tracking de Conversiones (Web Pixel)
*   **Crítico:** No usar ScriptTags (Legacy).
*   Implementar una extensión de tipo **Web Pixel**.
*   Suscribirse al evento estándar `checkout_completed`.
*   **Lógica del Píxel:** Recuperar el identificador de afiliado persistido y enviar un reporte detallado de la venta (incluyendo el total de la orden) al backend de la app.

### D. Sistema de Facturación (Billing API & Usage Charges)
*   **Monetización:** La app cobrará un 5% sobre el total de cada venta referida.
*   **Instalación:** Al instalar, la app debe solicitar un plan "Capped Amount" (ej: $100 USD mensual).
*   **Lógica:** Al recibir el evento de conversión del Web Pixel, el backend debe calcular el 5% de la venta y crear un `UsageRecord` mediante GraphQL en la suscripción activa de la tienda.

## 4. Requerimientos No Funcionales (Criterios de Evaluación Senior)

*   **Seguridad y Validaciones:** Validación estricta de integridad (firmas de seguridad) y sanitización de inputs en todas las comunicaciones con el backend. Uso de `zod` para validación de esquemas.
*   **Manejo de Errores GraphQL:** Implementar manejo de `Throttling` (reintentos con exponencial backoff, colas o leaky bucket) para la API de Shopify.
*   **Git Flow:** Adoptar Trunk-based development o Feature Branch workflow.
*   **Escalabilidad Teórica (Alta Concurrencia):** Las decisiones arquitectónicas deben contemplar escenarios de producción (1,000+ tiendas, miles de eventos/min), aunque el MVP sea local con SQLite.

## 5. Directrices Arquitectónicas y de Desarrollo

*   **Modelado de Datos (Prisma Schema):**
    *   `Shop`: `id`, `shopifyDomain`, `accessToken`, `cappedAmount`, `currentUsage`.
    *   `Affiliate`: `id` (String, único), `name`, `commissionPercentage` (Float), `shopId` (ForeignKey).
    *   `ReferralEvent`: `id`, `affiliateId` (ForeignKey), `orderId` (String, único), `totalAmount` (Float), `appCommission` (Float, 5%), `affiliateCommission` (Float), `status` (Enum: `PENDING`, `PROCESSED`, `FAILED`), `createdAt`.
*   **Idempotencia:** Es crucial que el procesamiento de eventos de facturación sea idempotente para evitar cobros duplicados. Utilizar `orderId` como clave de idempotencia.
*   **Manejo Asíncrono:** Considerar el uso de colas de mensajes (ej. BullMQ con Redis) para procesar `UsageRecords` de forma asíncrona en escenarios de alta concurrencia.
*   **Transición a Producción:**
    *   **Base de Datos:** Migrar de SQLite a PostgreSQL. Considerar estrategias de indexación y particionamiento para millones de registros.
    *   **Caching:** Usar Redis para caching de sesiones de tracking (si es necesario) y para colas de mensajes.
    *   **DevOps:** Docker para consistencia de entornos. Pipelines de CI/CD (GitHub Actions) incluyendo lint, test, build y deploy. Gestión de secretos. Monitoreo de salud.

## 6. Fases de Desarrollo (Según PLAN_DESARROLLO_AFFILIATE_ENGINE.md)

Los agentes deben referirse al `PLAN_DESARROLLO_AFFILIATE_ENGINE.md` para el desglose detallado de las fases de implementación:
1.  Fase de Inicialización y Configuración del Entorno.
2.  Fase de Facturación (Billing API Strategy).
3.  Fase de Captura de Tráfico y Web Pixel (Tracking).
4.  Fase de Backend y Procesamiento de Comisiones.
5.  Fase de Interfaz de Administrador (Polaris).
6.  Fase de Excelencia Técnica (Requerimientos Senior).
7.  Fase de Documentación y Sustentación (README).
8.  Entrega Final.

---
**Recordatorio:** Priorizar la seguridad, la robustez y la escalabilidad en cada decisión de diseño e implementación.
