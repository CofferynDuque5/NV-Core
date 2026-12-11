# Reglas de trabajo en NV Marketing (NV-Core)

Estas reglas valen para cualquier persona o asistente que cambie este repositorio.
El dueño exige que **ningún cambio rompa algo que ya funcionaba**.

## 1. Antes de entregar cualquier cambio: `pnpm verificar`

```bash
pnpm install --frozen-lockfile
pnpm verificar          # todo: ~10 min, levanta su propio PostgreSQL temporal
pnpm verificar:rapido   # solo tipos, lint, build y unitarias (mientras trabajas)
```

`pnpm verificar` (scripts/verificar.mjs) corre, en orden:

| Paso | Qué evita |
| --- | --- |
| dominio, prisma | contratos y cliente de base de datos desactualizados |
| migraciones | cambiar `schema.prisma` sin migración (rompe producción al arrancar) |
| tipos, lint, build | errores de compilación y de estilo |
| unit-api, unit-web | lógica rota (con umbral de cobertura) |
| integracion | 24 archivos `*.it.spec.ts` contra PostgreSQL real: reinicios de campañas, candados, horarios, @todos, Tienda, Cobros, Inbox, automatizaciones |
| e2e | **toda** la suite Playwright contra api + web reales |
| paquete | arma el paquete de cPanel, hace «Run NPM Install», lo arranca como Passenger (aplica las migraciones él mismo) y corre `e2e/flujos-clave.spec.ts` + `e2e/smoke.spec.ts` contra él |

Al terminar deja `verificacion-resultado.md` con la tabla de resultados.

**No se entrega nada con un paso en rojo.** No se salta, desactiva ni borra una
prueba para que pase: se arregla el código (o la prueba, si de verdad cambió lo
que se espera, y se explica por qué en el PR).

## 2. Cada cambio trae su prueba

- Si arreglas un error, añade la prueba que lo habría detectado.
- Si tocas un flujo de `e2e/flujos-clave.spec.ts` (WhatsApp, Inbox, grupos,
  campañas, Tienda, Cobros, informes, plan), mantén esa prueba al día.
- Funciones nuevas: prueba unitaria o de integración, y E2E si tiene pantalla.

## 3. Cómo se entrega (regla del dueño)

- Los cambios se numeran: **Cambio 1, Cambio 2, Cambio 3…** Cada uno es un PR
  apilado sobre el anterior.
- **No se arma un zip de cPanel por cada cambio.** Solo cuando el dueño diga
  «dame el zip actualizado» se arma UN zip con todos los Cambios pendientes,
  con la lista de cambios y de migraciones nuevas.
- El mensaje de entrega y el PR incluyen la tabla de `verificacion-resultado.md`
  (qué se verificó y el resultado), más lo que NO se pudo probar (por ejemplo,
  WhatsApp real, pagos reales) dicho claramente.
- El dueño lee en español y en lenguaje sencillo.

## 4. CI

`.github/workflows/ci.yml` corre lo mismo en cada PR: el trabajo «Typecheck ·
Lint · Build · Unit» y el trabajo «E2E (Playwright)», que llama a
`node scripts/verificar.mjs --solo=migraciones,integracion,e2e,paquete`.
Un PR con CI en rojo no se fusiona.

## 5. Datos y producción

- Nunca tocar producción (cPanel, la base de datos real, WhatsApp real) sin
  permiso explícito del dueño.
- Migraciones: solo hacia adelante, sin borrar datos; si una puede tardar o
  bloquear, avisarlo antes.
- Nada de datos inventados (métricas, pagos, clientes) presentados como reales.
