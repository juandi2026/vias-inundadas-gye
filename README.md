# Vías inundadas Guayaquil

Mapa de calles inundadas de Guayaquil: novedades oficiales o de prensa (con fuente y fecha) y reportes de usuarios que se borran solos, más rutas que esquivan las calles donde no se puede pasar.

- Mapa: OpenStreetMap (Leaflet).
- Rutas: servidor público Valhalla de FOSSGIS, con `exclude_locations` para esquivar los puntos inundados.
- Direcciones: Nominatim de OpenStreetMap.
- Datos: Supabase (tablas `reportes` y `oficiales`; los usuarios solo escriben por las funciones `reportar` y `votar`).

## Archivos
- `docs/`: la página (GitHub Pages la publica desde esta carpeta) (HTML, CSS, JS). `docs/config.js` lleva la URL y la clave publicable de Supabase.
- `sql/`: esquema de la base y novedades oficiales cargadas.

## Moderar
Para ocultar un reporte falso: en Supabase, tabla `reportes`, poner `oculto = true`. Un reporte también se oculta solo cuando 3 personas más dicen "Ya pasó" que "Sigue igual".
