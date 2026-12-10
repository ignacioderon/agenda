# Conectar la Agenda con Supabase y publicarla

Mientras `config.js` tenga los valores vacíos, la app funciona en **modo local**: los datos se guardan solo en el navegador. Cuando completes estos pasos, pedirá iniciar sesión y guardará todo en Supabase. Así podrás usarla desde cualquier dispositivo.

## 1. Crear el proyecto en Supabase

1. Entra en <https://supabase.com>, crea una cuenta y pulsa **New project**.
2. Elige un nombre (por ejemplo `agenda`), una contraseña para la base de datos (guárdala, aunque la app no la necesita) y la región más cercana (por ejemplo *West EU*).
3. Espera un par de minutos a que el proyecto esté listo.

## 2. Crear las tablas

1. En el menú lateral, abre **SQL Editor → New query**.
2. Copia todo el contenido de [`supabase/schema.sql`](supabase/schema.sql), pégalo y pulsa **Run**.
3. En **Table Editor** deberían aparecer las tablas `subjects` y `events`.

El script crea las tablas y activa las reglas de seguridad (RLS) para que cada usuario solo vea sus datos. También activa el tiempo real, para que los cambios se vean al momento en tus otros dispositivos.

## 3. Pegar las claves en `config.js`

1. Abre **Project Settings → API** (o el botón **Connect** de la parte superior).
2. Copia:
   - **Project URL** → `supabaseUrl`
   - **anon public** o **publishable key** → `supabaseAnonKey`
3. Pégalas en [`config.js`](config.js):

   ```js
   window.AGENDA_CONFIG = {
     supabaseUrl: 'https://xxxxxxxx.supabase.co',
     supabaseAnonKey: 'eyJhbGciOi...',
   };
   ```

> ⚠️ No pongas nunca la clave **service_role** / **secret**: esa clave se salta todas las reglas de seguridad. La *anon/publishable* sí puede ir en la web.

## 4. Configurar el inicio de sesión

En **Authentication → URL Configuration**:

- **Site URL**: la dirección donde publiques la web (paso 5). Mientras tanto, `http://localhost:5173`.
- **Redirect URLs**: añade `http://localhost:5173/**` y, cuando la tengas, la dirección pública (por ejemplo `https://mi-agenda.netlify.app/**`).

Esto hace falta para que funcionen los enlaces de los emails (confirmar la cuenta y recuperar la contraseña).

Por defecto, Supabase pide confirmar el email al registrarse. Si la app la vas a usar solo tú y prefieres saltarte ese paso, puedes desactivar **Confirm email** en **Authentication → Sign In / Providers → Email**.

## 5. Publicar la web

La app son archivos estáticos (`index.html`, `styles.css`, `app.js` y `config.js`), así que vale cualquier hosting gratuito:

- **Netlify Drop** (lo más rápido): entra en <https://app.netlify.com/drop> y arrastra la carpeta `Agenda`. Te da una dirección del tipo `https://nombre.netlify.app`.
- **Vercel**, **Cloudflare Pages** o **GitHub Pages** también sirven.

Después vuelve al paso 4 y pon esa dirección como *Site URL* y en *Redirect URLs*.

## 6. Primer uso

1. Abre la web y pulsa **Regístrate**. Confirma el email si te lo pide.
2. Si ya tenías datos en modo local **en ese mismo navegador**, aparecerá en la barra lateral el botón **☁ Subir datos de este navegador**. Púlsalo para pasarlos a tu cuenta.
   - Si los tienes en otro navegador, usa allí **⬇ Exportar copia** y aquí **⬆ Importar copia**.
3. Inicia sesión con la misma cuenta en el móvil o en otros ordenadores.

## Para probar en local con Supabase

```bash
python3 -m http.server 5173
```

Y abre <http://localhost:5173>.

## A tener en cuenta

- El plan gratuito de Supabase **pausa el proyecto tras 7 días sin actividad**. Se reactiva desde el panel de Supabase y no se pierde nada.
- **⬇ Exportar copia** sigue funcionando con Supabase: viene bien hacer una copia de vez en cuando.
