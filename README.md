# Agenda M

Calendario personal de Mariano. App web (GitHub Pages) con datos en Supabase.

- Los datos NO están en este repositorio: se guardan en Supabase (tabla `agenda`, una fila por usuario, solo la ve su dueño).
- Los turnos y citas de mamá se leen (solo lectura) de la tabla `estado` de Ekipo ML.
- Al publicar cambios: actualizar `APPV` en `index.html` y `version.txt` con el mismo sello; la app se recarga sola.
- `supabase/agenda.sql`: crear la tabla (una vez).
